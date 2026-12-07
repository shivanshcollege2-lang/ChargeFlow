const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { openDatabase } = require('../src/database');

const sourceIndex = process.argv.indexOf('--source');
const sourcePath = sourceIndex >= 0 ? process.argv[sourceIndex + 1] : null;
if (!sourcePath || !process.argv.includes('--confirm')) {
  console.error('Usage: node scripts/import-json.js --source <explicit-json-file> --confirm');
  process.exit(1);
}

const resolvedSource = path.resolve(sourcePath);
if (!fs.existsSync(resolvedSource) || !fs.statSync(resolvedSource).isFile()) {
  console.error('The specified source file does not exist.');
  process.exit(1);
}

let legacy;
try {
  legacy = JSON.parse(fs.readFileSync(resolvedSource, 'utf8'));
} catch {
  console.error('The specified source file is not valid JSON.');
  process.exit(1);
}

if (!legacy || !Array.isArray(legacy.users) || !Array.isArray(legacy.bookings)) {
  console.error('The source JSON must contain users and bookings arrays.');
  process.exit(1);
}

const db = openDatabase();
const insertUser = db.prepare(`
  INSERT OR IGNORE INTO users(id, name, email, password_hash, role, created_at)
  VALUES (?, ?, ?, ?, 'driver', ?)
`);
const getStation = db.prepare('SELECT id FROM stations WHERE id = ?');
const getUser = db.prepare('SELECT id FROM users WHERE id = ?');
const findPort = db.prepare(`
  SELECT p.id FROM charging_ports p
  WHERE p.station_id = ? AND p.status = 'Available' AND NOT EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.port_id = p.id AND b.status IN ('confirmed', 'in_progress')
      AND b.start_at < ? AND b.end_at > ?
  )
  ORDER BY p.id LIMIT 1
`);
const insertBooking = db.prepare(`
  INSERT OR IGNORE INTO bookings(id, user_id, station_id, port_id, start_at, end_at, start_date, start_time, status, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);
const insertNotification = db.prepare(`
  INSERT OR IGNORE INTO notifications(id, user_id, title, text, type, is_read, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?)
`);

let importedUsers = 0;
let importedBookings = 0;
let importedNotifications = 0;
let skippedRecords = 0;

try {
  db.exec('BEGIN IMMEDIATE');
  for (const user of legacy.users) {
    if (!user || typeof user.id !== 'string' || typeof user.name !== 'string'
      || typeof user.email !== 'string' || !/^\$2[aby]\$\d\d\$/.test(user.passwordHash || '')) {
      skippedRecords += 1;
      continue;
    }
    const result = insertUser.run(user.id, user.name.trim().slice(0, 80), user.email.trim().toLowerCase(), user.passwordHash, user.createdAt || new Date().toISOString());
    importedUsers += Number(result.changes);
  }
  for (const booking of legacy.bookings) {
    const dateTime = typeof booking.date === 'string' && typeof booking.time === 'string'
      ? new Date(`${booking.date}T${booking.time}:00`)
      : null;
    const duration = Number(booking.duration);
    const station = booking.stationId && getStation.get(booking.stationId);
    const status = ['confirmed', 'cancelled', 'completed', 'in_progress'].includes(booking.status)
      ? booking.status
      : 'confirmed';
    const user = booking.userId && getUser.get(booking.userId);
    if (!user || !station || !dateTime || Number.isNaN(dateTime.getTime())
      || ![30, 60, 90, 120].includes(duration) || status === 'in_progress') {
      skippedRecords += 1;
      continue;
    }
    const startAt = dateTime.getTime();
    const endAt = startAt + duration * 60000;
    const port = findPort.get(booking.stationId, endAt, startAt);
    if (!port) {
      skippedRecords += 1;
      continue;
    }
    const result = insertBooking.run(
      booking.id, booking.userId, booking.stationId, port.id, startAt, endAt,
      booking.date, booking.time, status, booking.createdAt || new Date().toISOString()
    );
    importedBookings += Number(result.changes);
  }
  for (const notification of Array.isArray(legacy.notifications) ? legacy.notifications : []) {
    if (!notification || typeof notification.userId !== 'string' || !getUser.get(notification.userId)
      || typeof notification.title !== 'string' || typeof notification.text !== 'string') {
      skippedRecords += 1;
      continue;
    }
    const result = insertNotification.run(
      typeof notification.id === 'string' ? notification.id : crypto.randomUUID(),
      notification.userId,
      notification.title.slice(0, 120),
      notification.text.slice(0, 1000),
      typeof notification.type === 'string' ? notification.type.slice(0, 30) : 'system',
      notification.read ? 1 : 0,
      notification.createdAt || new Date().toISOString()
    );
    importedNotifications += Number(result.changes);
  }
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  console.error('Import failed; no records were committed.');
  console.error(error.message);
  process.exitCode = 1;
} finally {
  db.close();
}

if (!process.exitCode) {
  console.log(`Import complete: ${importedUsers} users, ${importedBookings} bookings, ${importedNotifications} notifications, ${skippedRecords} skipped records.`);
  console.log('Sessions and notifications are intentionally not imported because legacy sessions are not linked to bookings.');
}
