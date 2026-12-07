const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { openDatabase } = require('./src/database');

const TOKEN_COOKIE = 'chargeflow_session';
const CSRF_COOKIE = 'chargeflow_csrf';
const TOKEN_LIFETIME_SECONDS = 60 * 60 * 24;
const EFFICIENCY_FACTOR = 0.9;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).{12,72}$/;
const VALID_CONNECTORS = new Set(['CCS2', 'CCS1', 'CHAdeMO', 'Type 2', 'NACS']);
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('ChargeFlow-invalid-login', 12);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createApp(options = {}) {
  const secret = options.secret || process.env.JWT_SECRET;
  if (!secret || secret.length < 32) throw new Error('JWT_SECRET must be set to a random value of at least 32 characters.');
  const db = options.db || openDatabase(options.databasePath);
  const clock = options.clock || (() => Date.now());
  const app = express();
  const publicDir = path.join(__dirname, 'public');

  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"]
      }
    },
    hsts: process.env.NODE_ENV === 'production' ? undefined : false,
    crossOriginEmbedderPolicy: false
  }));
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ message: 'Too many authentication attempts. Try again later.' })
  });
  app.use(express.json({ limit: '16kb', strict: true }));
  app.use((req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
    next();
  });
  app.use(express.static(publicDir, { index: false, dotfiles: 'deny' }));

  const nowIso = () => new Date(clock()).toISOString();
  const safeUser = user => ({ id: user.id, name: user.name, email: user.email, role: user.role });
  const cookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/' };
  const transaction = callback => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };
  const notify = (userId, title, text, type) => db.prepare(`
    INSERT INTO notifications(id, user_id, title, text, type, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(crypto.randomUUID(), userId, title, text, type, nowIso());
  const stationQuery = `
    SELECT s.id, s.name, s.address, s.city, s.status AS station_status,
      COUNT(p.id) AS total_ports,
      SUM(CASE WHEN p.status = 'Available' THEN 1 ELSE 0 END) AS available_ports,
      MAX(p.power_kw) AS max_power,
      MIN(p.price_per_kwh) AS min_price,
      (SELECT connector FROM charging_ports WHERE station_id = s.id ORDER BY connector LIMIT 1) AS connector
    FROM stations s LEFT JOIN charging_ports p ON p.station_id = s.id
  `;
  const mapStation = row => ({
    id: row.id,
    name: row.name,
    address: row.address,
    city: row.city,
    status: row.station_status === 'Maintenance' ? 'Maintenance' : (row.available_ports > 0 ? 'Available' : 'Busy'),
    availablePorts: row.station_status === 'Maintenance' ? 0 : Number(row.available_ports || 0),
    totalPorts: Number(row.total_ports || 0),
    power: row.max_power ? `${row.max_power} kW` : '0 kW',
    connector: row.connector || 'N/A',
    pricePerKwh: Number(row.min_price || 0)
  });
  const getStation = id => db.prepare(`${stationQuery} WHERE s.id = ? GROUP BY s.id`).get(id);
  const auth = (req, res, next) => {
    const token = req.cookies?.[TOKEN_COOKIE] || parseCookies(req.headers.cookie || '')[TOKEN_COOKIE];
    if (!token) return next(new HttpError(401, 'Login required.'));
    let payload;
    try {
      payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
    } catch {
      return next(new HttpError(401, 'Session expired. Please login again.'));
    }
    if (!payload || typeof payload !== 'object' || typeof payload.jti !== 'string' || typeof payload.sub !== 'string') {
      return next(new HttpError(401, 'Session expired. Please login again.'));
    }
    const tokenRecord = db.prepare('SELECT user_id, revoked_at, expires_at FROM auth_tokens WHERE jti = ?').get(payload.jti);
    if (!tokenRecord || tokenRecord.revoked_at || tokenRecord.expires_at <= clock()) {
      return next(new HttpError(401, 'Session expired. Please login again.'));
    }
    const user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(payload.sub);
    if (!user || user.id !== tokenRecord.user_id) return next(new HttpError(401, 'Session expired. Please login again.'));
    req.user = user;
    req.tokenId = payload.jti;
    next();
  };
  const operatorOnly = (req, res, next) => req.user.role === 'operator'
    ? next()
    : next(new HttpError(403, 'Access denied.'));
  const csrf = (req, res, next) => {
    const cookies = parseCookies(req.headers.cookie || '');
    const cookieToken = cookies[CSRF_COOKIE];
    const headerToken = req.get('X-CSRF-Token');
    const origin = req.get('Origin');
    if (origin && origin !== `${req.protocol}://${req.get('host')}`) return next(new HttpError(403, 'Request origin is not allowed.'));
    if (!cookieToken || !headerToken || !constantTimeEqual(cookieToken, headerToken)) return next(new HttpError(403, 'CSRF validation failed.'));
    next();
  };

  app.get('/api/health', (req, res, next) => {
    try {
      db.prepare('SELECT 1').get();
      res.json({ ok: true, service: 'ChargeFlow API', database: 'ok' });
    } catch (error) {
      next(error);
    }
  });
  app.get('/api/csrf', (req, res) => {
    let token = parseCookies(req.headers.cookie || '')[CSRF_COOKIE];
    if (!token || token.length < 32) token = crypto.randomBytes(32).toString('hex');
    res.cookie(CSRF_COOKIE, token, { secure: cookieOptions.secure, sameSite: 'strict', path: '/' });
    res.json({ csrfToken: token });
  });

  const requireCsrf = [csrf];
  app.post('/api/auth/register', loginLimiter, ...requireCsrf, asyncRoute(async (req, res) => {
    const name = inputString(req.body.name, 2, 80);
    const emailInput = inputString(req.body.email, 3, 254);
    const email = emailInput ? emailInput.toLowerCase() : null;
    const password = inputString(req.body.password, 12, 72);
    if (!name || !email || !EMAIL_PATTERN.test(email) || !PASSWORD_PATTERN.test(password)
      || Buffer.byteLength(password, 'utf8') > 72) {
      throw new HttpError(400, 'Enter a valid name, email and a 12-72 character password with upper-case, lower-case, number and symbol.');
    }
    const id = crypto.randomUUID();
    const passwordHash = await bcrypt.hash(password, 12);
    try {
      transaction(() => {
        db.prepare(`INSERT INTO users(id, name, email, password_hash, role, created_at)
          VALUES (?, ?, ?, ?, 'driver', ?)`).run(id, name, email, passwordHash, nowIso());
        notify(id, 'Welcome to ChargeFlow', 'Your driver account is ready.', 'system');
      });
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') throw new HttpError(409, 'Email is already registered.');
      throw error;
    }
    const user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(id);
    issueSession(user, res);
    res.status(201).json({ user: safeUser(user) });
  }));
  app.post('/api/auth/login', loginLimiter, ...requireCsrf, asyncRoute(async (req, res) => {
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const passwordLengthValid = Buffer.byteLength(password, 'utf8') <= 72;
    const user = EMAIL_PATTERN.test(email)
      ? db.prepare('SELECT id, name, email, password_hash, role FROM users WHERE email = ? COLLATE NOCASE').get(email)
      : null;
    const valid = await bcrypt.compare(passwordLengthValid ? password : '', user?.password_hash || DUMMY_PASSWORD_HASH);
    if (!user || !passwordLengthValid || !valid) throw new HttpError(401, 'Invalid email or password.');
    issueSession(user, res);
    res.json({ user: safeUser(user) });
  }));
  app.post('/api/auth/logout', auth, ...requireCsrf, (req, res) => {
    db.prepare('UPDATE auth_tokens SET revoked_at = ? WHERE jti = ?').run(nowIso(), req.tokenId);
    res.clearCookie(TOKEN_COOKIE, cookieOptions);
    res.json({ message: 'Logged out.' });
  });

  app.get('/api/stations', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100).toLowerCase() : '';
    const status = typeof req.query.status === 'string' ? req.query.status : 'all';
    if (!['all', 'Available', 'Busy', 'Maintenance'].includes(status)) throw new HttpError(400, 'Invalid station status filter.');
    const rows = db.prepare(`${stationQuery} GROUP BY s.id ORDER BY s.name`).all();
    const stations = rows.map(mapStation).filter(station =>
      (!query || `${station.name} ${station.city} ${station.address}`.toLowerCase().includes(query))
      && (status === 'all' || station.status === status));
    res.json({ stations });
  });
  app.get('/api/stations/:id', (req, res) => {
    const row = getStation(req.params.id);
    if (!row) throw new HttpError(404, 'Station not found.');
    const station = mapStation(row);
    station.ports = db.prepare('SELECT id, connector, power_kw AS powerKw, price_per_kwh AS pricePerKwh, status FROM charging_ports WHERE station_id = ? ORDER BY id')
      .all(station.id);
    res.json({ station });
  });

  app.get('/api/dashboard', auth, (req, res) => {
    const bookings = db.prepare(`
      SELECT b.id, b.station_id AS stationId, s.name AS stationName, b.start_date AS date,
        b.start_time AS time, ((b.end_at - b.start_at) / 60000) AS duration, b.status
      FROM bookings b JOIN stations s ON s.id = b.station_id
      WHERE b.user_id = ? ORDER BY b.start_at DESC
    `).all(req.user.id);
    const sessions = db.prepare(`
      SELECT cs.id, cs.station_id AS stationId, s.name AS stationName, cs.started_at AS startedAt,
        cs.ended_at AS endedAt, cs.duration_minutes AS durationMinutes, cs.status, cs.energy_kwh AS energyKwh, cs.cost
      FROM charging_sessions cs JOIN stations s ON s.id = cs.station_id
      WHERE cs.user_id = ? ORDER BY cs.started_at DESC
    `).all(req.user.id);
    const notifications = db.prepare(`
      SELECT id, title, text, type, is_read AS read, created_at AS createdAt
      FROM notifications WHERE user_id = ? ORDER BY created_at DESC
    `).all(req.user.id).map(item => ({ ...item, read: Boolean(item.read) }));
    const energyKwh = sessions.reduce((sum, session) => sum + Number(session.energyKwh), 0);
    res.json({
      bookings, sessions, notifications,
      stats: {
        bookings: bookings.length,
        activeSession: sessions.some(session => session.status === 'active'),
        energyKwh,
        unread: notifications.filter(notification => !notification.read).length
      }
    });
  });

  app.post('/api/bookings', auth, ...requireCsrf, (req, res) => {
    const { stationId, date, time } = req.body;
    const duration = Number(req.body.duration);
    const start = parseLocalDateTime(date, time);
    if (!inputString(stationId, 1, 100) || !start || ![30, 60, 90, 120].includes(duration)) {
      throw new HttpError(400, 'Invalid booking details.');
    }
    if (start.getTime() <= clock()) throw new HttpError(400, 'Booking time must be in the future.');
    const station = db.prepare('SELECT id, status FROM stations WHERE id = ?').get(stationId);
    if (!station) throw new HttpError(404, 'Station not found.');
    if (station.status !== 'Available') throw new HttpError(409, 'This station is currently unavailable.');
    const booking = transaction(() => {
      const endAt = start.getTime() + duration * 60000;
      const ports = db.prepare(`
        SELECT p.id FROM charging_ports p
        WHERE p.station_id = ? AND p.status = 'Available'
          AND NOT EXISTS (
            SELECT 1 FROM bookings b
            WHERE b.port_id = p.id AND b.status IN ('confirmed', 'in_progress')
              AND b.start_at < ? AND b.end_at > ?
          )
        ORDER BY p.id
      `).all(stationId, endAt, start.getTime());
      if (!ports.length) throw new HttpError(409, 'No charging port is available for that time.');
      const id = `BK-${crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
      db.prepare(`INSERT INTO bookings(id, user_id, station_id, port_id, start_at, end_at, start_date, start_time, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?)`)
        .run(id, req.user.id, stationId, ports[0].id, start.getTime(), endAt, date, time, nowIso());
      notify(req.user.id, 'Booking confirmed', `${stationId} • ${date} at ${time}`, 'booking');
      return { id, userId: req.user.id, stationId, date, time, duration, status: 'confirmed' };
    });
    res.status(201).json({ booking });
  });
  app.patch('/api/bookings/:id/cancel', auth, ...requireCsrf, (req, res) => {
    const result = transaction(() => {
      const booking = db.prepare('SELECT id, station_id, user_id, start_at, status FROM bookings WHERE id = ? AND user_id = ?')
        .get(req.params.id, req.user.id);
      if (!booking) throw new HttpError(404, 'Booking not found.');
      if (booking.status !== 'confirmed' || booking.start_at <= clock()) throw new HttpError(409, 'This booking can no longer be cancelled.');
      db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(booking.id);
      const station = db.prepare('SELECT name FROM stations WHERE id = ?').get(booking.station_id);
      notify(req.user.id, 'Booking cancelled', station.name, 'booking');
      return true;
    });
    res.json({ message: result ? 'Booking cancelled.' : 'Booking not cancelled.' });
  });

  app.post('/api/sessions/start', auth, ...requireCsrf, (req, res) => {
    const bookingId = inputString(req.body.bookingId, 1, 100);
    if (!bookingId) throw new HttpError(400, 'A booking is required to start charging.');
    const result = transaction(() => {
      const booking = db.prepare(`
        SELECT b.*, s.name AS station_name, s.status AS station_status, p.status AS port_status
        FROM bookings b
        JOIN stations s ON s.id = b.station_id
        JOIN charging_ports p ON p.id = b.port_id
        WHERE b.id = ? AND b.user_id = ?
      `).get(bookingId, req.user.id);
      if (!booking) throw new HttpError(404, 'Booking not found.');
      if (booking.status !== 'confirmed') throw new HttpError(409, 'This booking cannot start a session.');
      const now = clock();
      if (now < booking.start_at) throw new HttpError(409, 'The booking start time has not arrived.');
      if (now >= booking.end_at) {
        db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ? AND status = 'confirmed'").run(booking.id);
        return { expired: true };
      }
      if (booking.station_status === 'Maintenance' || booking.port_status !== 'Available') {
        throw new HttpError(409, 'The reserved charging port is unavailable.');
      }
      const id = `SS-${crypto.randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`;
      const startedAt = nowIso();
      db.prepare(`INSERT INTO charging_sessions(id, booking_id, user_id, station_id, port_id, started_at, status)
        VALUES (?, ?, ?, ?, ?, ?, 'active')`)
        .run(id, booking.id, req.user.id, booking.station_id, booking.port_id, startedAt);
      db.prepare("UPDATE bookings SET status = 'in_progress' WHERE id = ?").run(booking.id);
      db.prepare("UPDATE charging_ports SET status = 'Busy' WHERE id = ?").run(booking.port_id);
      notify(req.user.id, 'Charging started', `${booking.station_name} • ${id}`, 'session');
      return { session: {
        id, bookingId: booking.id, stationId: booking.station_id, stationName: booking.station_name,
        startedAt, status: 'active', energyKwh: 0, cost: 0
      } };
    });
    if (result.expired) throw new HttpError(409, 'This booking has expired.');
    res.status(201).json({ session: result.session });
  });
  app.patch('/api/sessions/:id/complete', auth, ...requireCsrf, (req, res) => {
    const session = transaction(() => {
      const current = db.prepare(`
        SELECT cs.*, p.power_kw, p.price_per_kwh, s.name AS station_name
        FROM charging_sessions cs
        JOIN charging_ports p ON p.id = cs.port_id
        JOIN stations s ON s.id = cs.station_id
        WHERE cs.id = ? AND cs.user_id = ?
      `).get(req.params.id, req.user.id);
      if (!current || current.status !== 'active') throw new HttpError(404, 'Active session not found.');
      const endedAt = new Date(clock());
      const elapsedHours = Math.max(0, (endedAt.getTime() - Date.parse(current.started_at)) / 3600000);
      const durationMinutes = Math.max(0, Math.round(elapsedHours * 60));
      const energyKwh = Number((current.power_kw * elapsedHours * EFFICIENCY_FACTOR).toFixed(3));
      const cost = Number((energyKwh * current.price_per_kwh).toFixed(2));
      db.prepare(`UPDATE charging_sessions SET ended_at = ?, duration_minutes = ?, energy_kwh = ?, cost = ?, status = 'completed'
        WHERE id = ? AND status = 'active'`)
        .run(endedAt.toISOString(), durationMinutes, energyKwh, cost, current.id);
      const bookingUpdate = db.prepare("UPDATE bookings SET status = 'completed' WHERE id = ? AND status = 'in_progress'")
        .run(current.booking_id);
      if (Number(bookingUpdate.changes) !== 1) throw new Error('Booking state could not be completed.');
      const released = db.prepare(`
        UPDATE charging_ports
        SET status = CASE WHEN (SELECT status FROM stations WHERE id = charging_ports.station_id) = 'Maintenance'
          THEN 'Maintenance' ELSE 'Available' END
        WHERE id = ? AND status = 'Busy'
      `).run(current.port_id);
      if (Number(released.changes) !== 1) throw new Error('Charging port state could not be released.');
      notify(req.user.id, 'Charging session completed', `${energyKwh} kWh • ₹${cost}`, 'session');
      return {
        id: current.id, bookingId: current.booking_id, stationId: current.station_id,
        stationName: current.station_name, startedAt: current.started_at, endedAt: endedAt.toISOString(),
        durationMinutes, status: 'completed', energyKwh, cost
      };
    });
    res.json({ session });
  });

  app.patch('/api/notifications/:id/read', auth, ...requireCsrf, (req, res) => {
    const result = db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')
      .run(req.params.id, req.user.id);
    if (!result.changes) throw new HttpError(404, 'Notification not found.');
    const notification = db.prepare('SELECT id, title, text, type, is_read AS read, created_at AS createdAt FROM notifications WHERE id = ?')
      .get(req.params.id);
    res.json({ notification: { ...notification, read: Boolean(notification.read) } });
  });

  app.get('/api/operator/stations', auth, operatorOnly, (req, res) => {
    const rows = db.prepare(`${stationQuery} GROUP BY s.id ORDER BY s.name`).all();
    res.json({ stations: rows.map(mapStation) });
  });
  app.patch('/api/operator/stations/:id', auth, operatorOnly, ...requireCsrf, (req, res) => {
    const { status } = req.body;
    if (Object.keys(req.body).length !== 1 || !['Available', 'Maintenance'].includes(status)) {
      throw new HttpError(400, 'Only Available or Maintenance station status changes are allowed.');
    }
    const station = db.prepare('SELECT id, status FROM stations WHERE id = ?').get(req.params.id);
    if (!station) throw new HttpError(404, 'Station not found.');
    transaction(() => {
      db.prepare('UPDATE stations SET status = ? WHERE id = ?').run(status, station.id);
      addAudit(req.user.id, 'station.status.updated', 'station', station.id, {
        before: station.status,
        after: status
      });
    });
    res.json({ station: mapStation(getStation(station.id)) });
  });
  app.patch('/api/operator/ports/:id', auth, operatorOnly, ...requireCsrf, (req, res) => {
    const allowed = new Set(['connector', 'powerKw', 'pricePerKwh', 'status']);
    const keys = Object.keys(req.body);
    if (!keys.length || keys.some(key => !allowed.has(key) || req.body[key] === null)) {
      throw new HttpError(400, 'Unsupported charging-port field or value.');
    }
    const oldPort = db.prepare('SELECT * FROM charging_ports WHERE id = ?').get(req.params.id);
    if (!oldPort) throw new HttpError(404, 'Charging port not found.');
    if (oldPort.status === 'Busy') throw new HttpError(409, 'A busy port cannot be modified.');
    const connector = req.body.connector ?? oldPort.connector;
    const powerKw = req.body.powerKw ?? oldPort.power_kw;
    const pricePerKwh = req.body.pricePerKwh ?? oldPort.price_per_kwh;
    const status = req.body.status ?? oldPort.status;
    if (!VALID_CONNECTORS.has(connector) || !Number.isFinite(powerKw) || powerKw < 1 || powerKw > 500
      || !Number.isFinite(pricePerKwh) || pricePerKwh < 0 || pricePerKwh > 10000
      || !['Available', 'Maintenance'].includes(status)) throw new HttpError(400, 'Invalid charging-port values.');
    transaction(() => {
      db.prepare('UPDATE charging_ports SET connector = ?, power_kw = ?, price_per_kwh = ?, status = ? WHERE id = ?')
        .run(connector, powerKw, pricePerKwh, status, oldPort.id);
      addAudit(req.user.id, 'charging_port.updated', 'charging_port', oldPort.id, {
        before: {
          connector: oldPort.connector,
          powerKw: oldPort.power_kw,
          pricePerKwh: oldPort.price_per_kwh,
          status: oldPort.status
        },
        after: { connector, powerKw, pricePerKwh, status }
      });
    });
    const port = db.prepare('SELECT id, station_id AS stationId, connector, power_kw AS powerKw, price_per_kwh AS pricePerKwh, status FROM charging_ports WHERE id = ?')
      .get(oldPort.id);
    res.json({ port });
  });

  app.use('/api', (req, res, next) => next(new HttpError(404, 'API endpoint not found.')));
  app.get('*', (req, res) => res.sendFile(path.join(publicDir, 'index.html')));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
      return res.status(400).json({ message: 'Invalid JSON request body.' });
    }
    if (error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY' || error.code === 'SQLITE_CONSTRAINT_CHECK') {
      return res.status(400).json({ message: 'The request violates a data constraint.' });
    }
    if (error.code === 'SQLITE_BUSY') {
      return res.status(503).json({ message: 'The service is temporarily busy. Please retry.' });
    }
    if (error.status && error.status >= 400 && error.status < 500) return res.status(error.status).json({ message: error.message });
    console.error('ChargeFlow request failed:', error);
    return res.status(500).json({ message: 'An unexpected server error occurred.' });
  });

  function issueSession(user, res) {
    const tokenId = crypto.randomUUID();
    const expiresAt = clock() + TOKEN_LIFETIME_SECONDS * 1000;
    const token = jwt.sign({ sub: user.id, jti: tokenId }, secret, {
      algorithm: 'HS256', expiresIn: TOKEN_LIFETIME_SECONDS
    });
    db.prepare('INSERT INTO auth_tokens(jti, user_id, expires_at) VALUES (?, ?, ?)')
      .run(tokenId, user.id, expiresAt);
    res.cookie(TOKEN_COOKIE, token, { ...cookieOptions, maxAge: TOKEN_LIFETIME_SECONDS * 1000 });
  }
  function addAudit(operatorId, action, entityType, entityId, changes) {
    db.prepare('INSERT INTO operator_audit(id, operator_id, action, entity_type, entity_id, changes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(crypto.randomUUID(), operatorId, action, entityType, entityId, JSON.stringify(changes), nowIso());
  }
  app.locals.database = db;
  return app;
}

function inputString(value, min, max) {
  return typeof value === 'string' && value.trim().length >= min && value.trim().length <= max
    ? value.trim()
    : null;
}

function parseLocalDateTime(date, time) {
  if (typeof date !== 'string' || typeof time !== 'string'
    || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const parsed = new Date(`${date}T${time}:00`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) return null;
  const [year, month, day] = date.split('-').map(Number);
  const [hours, minutes] = time.split(':').map(Number);
  return parsed.getFullYear() === year && parsed.getMonth() === month - 1
    && parsed.getDate() === day && parsed.getHours() === hours && parsed.getMinutes() === minutes
    ? parsed
    : null;
}

function parseCookies(header) {
  return Object.fromEntries(header.split(';').map(part => {
    const separator = part.indexOf('=');
    return separator < 0 ? ['', ''] : [part.slice(0, separator).trim(), part.slice(separator + 1).trim()];
  }).filter(([key]) => key));
}

function constantTimeEqual(left, right) {
  const a = Buffer.from(left || '');
  const b = Buffer.from(right || '');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

if (require.main === module) {
  let secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    console.error('JWT_SECRET must be configured with a random value of at least 32 characters.');
    process.exitCode = 1;
  } else {
    const app = createApp({ secret });
    const port = Number(process.env.PORT || 5000);
    const server = app.listen(port, () => console.log(`ChargeFlow running at http://localhost:${port}`));
    const shutdown = () => server.close(() => {
      app.locals.database.close();
      process.exit(0);
    });
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  }
}

module.exports = { createApp };
