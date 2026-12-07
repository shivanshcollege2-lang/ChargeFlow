const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const DEFAULT_DATABASE_PATH = path.join(__dirname, '..', 'data', 'chargeflow.sqlite');

const demoStations = [
  { id: 'ST-001', name: 'ChargeFlow Connaught Place', address: 'Block A, Connaught Place', city: 'New Delhi', power: 120, connector: 'CCS2', price: 12, ports: 6 },
  { id: 'ST-002', name: 'ChargeFlow Saket', address: 'Select Citywalk, Saket', city: 'New Delhi', power: 60, connector: 'CCS2', price: 11, ports: 4 },
  { id: 'ST-003', name: 'ChargeFlow Aerocity', address: 'Worldmark, Aerocity', city: 'New Delhi', power: 150, connector: 'CCS2', price: 13, ports: 4 },
  { id: 'ST-004', name: 'ChargeFlow Sector 18', address: 'Sector 18 Metro Plaza', city: 'Noida', power: 100, connector: 'CCS2', price: 12, ports: 5 },
  { id: 'ST-005', name: 'ChargeFlow Cyber Hub', address: 'DLF Cyber Hub', city: 'Gurugram', power: 180, connector: 'CCS2', price: 14, ports: 4 },
  { id: 'ST-006', name: 'ChargeFlow Nehru Place', address: 'Nehru Place', city: 'New Delhi', power: 90, connector: 'CCS2', price: 11, ports: 3 }
];

function openDatabase(databasePath = process.env.DB_PATH || DEFAULT_DATABASE_PATH) {
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new Database(databasePath);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  migrate(db);
  seedDemoStations(db);
  return db;
}

function migrate(db) {
  const version = db.prepare('PRAGMA user_version').get().user_version;
  if (version > 1) throw new Error(`Database schema version ${version} is newer than this application supports.`);
  if (version === 1) return;

  db.exec(`
    BEGIN IMMEDIATE;
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL CHECK(length(name) BETWEEN 2 AND 80),
      email TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'driver' CHECK(role IN ('driver', 'operator')),
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE stations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      city TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Available' CHECK(status IN ('Available', 'Busy', 'Maintenance')),
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE charging_ports (
      id TEXT PRIMARY KEY,
      station_id TEXT NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
      connector TEXT NOT NULL CHECK(length(connector) BETWEEN 2 AND 30),
      power_kw REAL NOT NULL CHECK(power_kw > 0 AND power_kw <= 500),
      price_per_kwh REAL NOT NULL CHECK(price_per_kwh >= 0 AND price_per_kwh <= 10000),
      status TEXT NOT NULL DEFAULT 'Available' CHECK(status IN ('Available', 'Busy', 'Maintenance')),
      UNIQUE(station_id, id)
    ) STRICT;
    CREATE TABLE bookings (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      station_id TEXT NOT NULL REFERENCES stations(id),
      port_id TEXT NOT NULL REFERENCES charging_ports(id),
      start_at INTEGER NOT NULL,
      end_at INTEGER NOT NULL CHECK(end_at > start_at),
      start_date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('confirmed', 'in_progress', 'completed', 'cancelled')),
      created_at TEXT NOT NULL,
      UNIQUE(user_id, id),
      FOREIGN KEY(station_id, port_id) REFERENCES charging_ports(station_id, id)
    ) STRICT;
    CREATE TABLE charging_sessions (
      id TEXT PRIMARY KEY,
      booking_id TEXT NOT NULL UNIQUE REFERENCES bookings(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      station_id TEXT NOT NULL REFERENCES stations(id),
      port_id TEXT NOT NULL REFERENCES charging_ports(id),
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_minutes INTEGER,
      energy_kwh REAL NOT NULL DEFAULT 0 CHECK(energy_kwh >= 0),
      cost REAL NOT NULL DEFAULT 0 CHECK(cost >= 0),
      status TEXT NOT NULL CHECK(status IN ('active', 'completed')),
      FOREIGN KEY(user_id, booking_id) REFERENCES bookings(user_id, id),
      FOREIGN KEY(station_id, port_id) REFERENCES charging_ports(station_id, id)
    ) STRICT;
    CREATE TABLE notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      text TEXT NOT NULL,
      type TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0 CHECK(is_read IN (0, 1)),
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE auth_tokens (
      jti TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      revoked_at TEXT
    ) STRICT;
    CREATE TABLE operator_audit (
      id TEXT PRIMARY KEY,
      operator_id TEXT NOT NULL REFERENCES users(id),
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      changes TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX idx_ports_station_status ON charging_ports(station_id, status);
    CREATE INDEX idx_bookings_overlap ON bookings(port_id, start_at, end_at, status);
    CREATE INDEX idx_bookings_user_start ON bookings(user_id, start_at);
    CREATE INDEX idx_sessions_user_start ON charging_sessions(user_id, started_at);
    CREATE INDEX idx_notifications_user_created ON notifications(user_id, created_at);
    CREATE INDEX idx_tokens_expiry ON auth_tokens(expires_at);
    PRAGMA user_version = 1;
    COMMIT;
  `);
}

function seedDemoStations(db) {
  const insertStation = db.prepare(`
    INSERT OR IGNORE INTO stations(id, name, address, city, status, created_at)
    VALUES (?, ?, ?, ?, 'Available', ?)
  `);
  const insertPort = db.prepare(`
    INSERT OR IGNORE INTO charging_ports(id, station_id, connector, power_kw, price_per_kwh, status)
    VALUES (?, ?, ?, ?, ?, 'Available')
  `);
  const now = new Date().toISOString();
  const seed = db.transaction(() => {
    for (const station of demoStations) {
      insertStation.run(station.id, station.name, station.address, station.city, now);
      for (let index = 1; index <= station.ports; index += 1) {
        insertPort.run(`${station.id}-P${String(index).padStart(2, '0')}`, station.id, station.connector, station.power, station.price,);
      }
    }
  });
  seed();
}

module.exports = { DEFAULT_DATABASE_PATH, demoStations, openDatabase };
