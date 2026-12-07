const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { createApp } = require('../server');

const SECRET = 'test-secret-with-more-than-thirty-two-characters';
const PASSWORD = 'StrongPass123!';

function futureSlot(offsetMinutes = 30) {
  const start = new Date(Date.now() + offsetMinutes * 60000);
  start.setSeconds(0, 0);
  return {
    start,
    date: `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`,
    time: `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`
  };
}

class ApiClient {
  constructor(baseUrl) {
    this.baseUrl = baseUrl;
    this.cookies = new Map();
  }

  async request(url, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    const headers = { ...(options.headers || {}) };
    if (options.body !== undefined && !headers['Content-Type'] && !headers['content-type']) {
      headers['Content-Type'] = 'application/json';
    }
    if (this.cookies.size) headers.Cookie = [...this.cookies].map(([key, value]) => `${key}=${value}`).join('; ');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const csrf = this.cookies.get('chargeflow_csrf');
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    const response = await fetch(`${this.baseUrl}${url}`, { ...options, method, headers });
    const setCookies = response.headers.getSetCookie ? response.headers.getSetCookie() : [response.headers.get('set-cookie') || ''];
    for (const header of setCookies) {
      const match = header.match(/^(chargeflow_[^=]+)=([^;]*)/);
      if (match) {
        if (header.includes('Max-Age=0')) this.cookies.delete(match[1]);
        else this.cookies.set(match[1], match[2]);
      }
    }
    const body = await response.json().catch(() => ({}));
    return { response, body, setCookies };
  }

  async csrf() {
    return this.request('/api/csrf');
  }

  async register(name = 'Test Driver', email = `driver-${crypto.randomUUID()}@example.test`, extra = {}) {
    await this.csrf();
    return this.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password: PASSWORD, ...extra })
    });
  }
}

async function setup(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chargeflow-test-'));
  let now = Date.now();
  const app = createApp({
    secret: SECRET,
    databasePath: path.join(directory, 'test.sqlite'),
    clock: () => now
  });
  const server = app.listen(0);
  await new Promise(resolve => server.once('listening', resolve));
  const client = new ApiClient(`http://127.0.0.1:${server.address().port}`);
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    app.locals.database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });
  return { app, client, setNow: value => { now = value; } };
}

async function book(client, slot, stationId = 'ST-001', duration = 30) {
  return client.request('/api/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stationId, date: slot.date, time: slot.time, duration })
  });
}

test('health endpoint, security headers, and unknown API routes are explicit', async t => {
  const { client } = await setup(t);
  const home = await client.request('/');
  assert.equal(home.response.status, 200);
  assert.match(home.response.headers.get('content-type'), /text\/html/);
  const stylesheet = await client.request('/css/style.css');
  assert.equal(stylesheet.response.status, 200);
  assert.match(stylesheet.response.headers.get('content-type'), /text\/css/);
  const health = await client.request('/api/health');
  assert.equal(health.response.status, 200);
  assert.equal(health.body.database, 'ok');
  assert.equal(health.response.headers.get('x-content-type-options'), 'nosniff');
  const missing = await client.request('/api/not-a-route');
  assert.equal(missing.response.status, 404);
  assert.match(missing.response.headers.get('content-type'), /application\/json/);
});

test('registration validates credentials and issues revocable HttpOnly cookies', async t => {
  const { client } = await setup(t);
  const missingCsrf = await client.request('/api/auth/register', {
    method: 'POST', body: JSON.stringify({ name: 'Test Driver', email: 'a@example.test', password: PASSWORD })
  });
  assert.equal(missingCsrf.response.status, 403);
  await client.csrf();
  const weak = await client.request('/api/auth/register', {
    method: 'POST', body: JSON.stringify({ name: 'Test Driver', email: 'a@example.test', password: 'short' })
  });
  assert.equal(weak.response.status, 400);
  const unsupportedContentType = await client.request('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ name: 'Test Driver', email: 'plain@example.test', password: PASSWORD })
  });
  assert.equal(unsupportedContentType.response.status, 400);
  const oversizedUtf8Password = await client.register('Test Driver', 'bytes@example.test', {
    password: `StrongPass123!${'é'.repeat(30)}`
  });
  assert.equal(oversizedUtf8Password.response.status, 400);
  const created = await client.register('Test Driver', 'valid@example.test', { role: 'operator' });
  assert.equal(created.response.status, 201);
  assert.equal(created.body.user.role, 'driver');
  assert.equal('token' in created.body, false);
  assert.ok(created.setCookies.some(cookie => cookie.includes('chargeflow_session=') && cookie.includes('HttpOnly')));
  const logout = await client.request('/api/auth/logout', { method: 'POST' });
  assert.equal(logout.response.status, 200);
  const revoked = await client.request('/api/dashboard');
  assert.equal(revoked.response.status, 401);
});

test('invalid credentials fail safely and login responses do not disclose users', async t => {
  const { client } = await setup(t);
  await client.csrf();
  const result = await client.request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'unknown@example.test', password: 'WrongPassword123!' })
  });
  assert.equal(result.response.status, 401);
  assert.deepEqual(result.body, { message: 'Invalid email or password.' });
});

test('authentication attempts are rate limited', async t => {
  const { client } = await setup(t);
  await client.csrf();
  const attempts = [];
  for (let index = 0; index < 11; index += 1) {
    attempts.push(await client.request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'unknown@example.test', password: 'WrongPassword123!' })
    }));
  }
  assert.equal(attempts[9].response.status, 401);
  assert.equal(attempts[10].response.status, 429);
});

test('booking validates time, duration, and past dates', async t => {
  const { client } = await setup(t);
  await client.register();
  const past = new Date(Date.now() - 86400000);
  const pastSlot = {
    date: `${past.getFullYear()}-${String(past.getMonth() + 1).padStart(2, '0')}-${String(past.getDate()).padStart(2, '0')}`,
    time: '10:00'
  };
  assert.equal((await book(client, pastSlot)).response.status, 400);
  const future = futureSlot();
  assert.equal((await book(client, future, 'ST-001', 15)).response.status, 400);
  assert.equal((await book(client, { ...future, time: '25:00' })).response.status, 400);
  assert.equal((await book(client, { date: '2026-02-31', time: '12:00' })).response.status, 400);
});

test('overlapping bookings share ports safely while adjacent reservations are allowed', async t => {
  const { client } = await setup(t);
  await client.register();
  const slot = futureSlot(40);
  const results = [];
  for (let index = 0; index < 6; index += 1) results.push(await book(client, slot, 'ST-001', 60));
  assert.ok(results.every(result => result.response.status === 201));
  const overlapping = await book(client, slot, 'ST-001', 60);
  assert.equal(overlapping.response.status, 409);

  const adjacentStart = new Date(slot.start.getTime() + 60 * 60000);
  const adjacent = {
    date: `${adjacentStart.getFullYear()}-${String(adjacentStart.getMonth() + 1).padStart(2, '0')}-${String(adjacentStart.getDate()).padStart(2, '0')}`,
    time: `${String(adjacentStart.getHours()).padStart(2, '0')}:${String(adjacentStart.getMinutes()).padStart(2, '0')}`
  };
  assert.equal((await book(client, adjacent, 'ST-001', 30)).response.status, 201);
});

test('concurrent booking requests cannot over-reserve the station ports', async t => {
  const { client } = await setup(t);
  await client.register();
  const slot = futureSlot(50);
  const results = await Promise.all(Array.from({ length: 8 }, () => book(client, slot, 'ST-002', 60)));
  assert.equal(results.filter(result => result.response.status === 201).length, 4);
  assert.equal(results.filter(result => result.response.status === 409).length, 4);
});

test('bookings and notifications are scoped to their owner', async t => {
  const { app, client: first } = await setup(t);
  const second = new ApiClient(first.baseUrl);
  await first.register('First Driver', 'first@example.test');
  await second.register('Second Driver', 'second@example.test');
  const created = await book(first, futureSlot(40));
  assert.equal(created.response.status, 201);
  const dashboard = await second.request('/api/dashboard');
  assert.equal(dashboard.body.bookings.length, 0);
  const cancel = await second.request(`/api/bookings/${created.body.booking.id}/cancel`, { method: 'PATCH' });
  assert.equal(cancel.response.status, 404);
  const notificationId = app.locals.database.prepare('SELECT id FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(created.body.booking.userId).id;
  assert.equal((await second.request(`/api/notifications/${notificationId}/read`, { method: 'PATCH' })).response.status, 404);
  assert.equal((await first.request(`/api/bookings/${created.body.booking.id}/cancel`, { method: 'PATCH' })).response.status, 200);
  assert.equal((await first.request(`/api/bookings/${created.body.booking.id}/cancel`, { method: 'PATCH' })).response.status, 409);
});

test('a booking gates sessions, multiple ports run concurrently, and completion restores only its port', async t => {
  const { app, client, setNow } = await setup(t);
  const second = new ApiClient(client.baseUrl);
  await client.register('First Driver', 'first-session@example.test');
  await second.register('Second Driver', 'second-session@example.test');
  const slot = futureSlot(2);
  const firstBooking = await book(client, slot);
  const secondBooking = await book(second, slot);
  assert.equal(firstBooking.response.status, 201);
  assert.equal(secondBooking.response.status, 201);
  const noBooking = await client.request('/api/sessions/start', { method: 'POST', body: JSON.stringify({ stationId: 'ST-001' }) });
  assert.equal(noBooking.response.status, 400);
  const early = await client.request('/api/sessions/start', {
    method: 'POST', body: JSON.stringify({ bookingId: firstBooking.body.booking.id })
  });
  assert.equal(early.response.status, 409);
  const foreign = await second.request('/api/sessions/start', {
    method: 'POST', body: JSON.stringify({ bookingId: firstBooking.body.booking.id })
  });
  assert.equal(foreign.response.status, 404);

  setNow(slot.start.getTime());
  const firstSession = await client.request('/api/sessions/start', {
    method: 'POST', body: JSON.stringify({ bookingId: firstBooking.body.booking.id })
  });
  const secondSession = await second.request('/api/sessions/start', {
    method: 'POST', body: JSON.stringify({ bookingId: secondBooking.body.booking.id })
  });
  assert.equal(firstSession.response.status, 201);
  assert.equal(secondSession.response.status, 201);
  assert.equal((await second.request(`/api/sessions/${firstSession.body.session.id}/complete`, { method: 'PATCH' })).response.status, 404);
  const passwordHash = bcrypt.hashSync(PASSWORD, 4);
  app.locals.database.prepare(`
    INSERT INTO users(id, name, email, password_hash, role, created_at)
    VALUES ('operator-session-test', 'Operator User', 'session-operator@example.test', ?, 'operator', ?)
  `).run(passwordHash, new Date().toISOString());
  const operator = new ApiClient(client.baseUrl);
  await operator.csrf();
  await operator.request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: 'session-operator@example.test', password: PASSWORD })
  });
  assert.equal((await operator.request('/api/operator/ports/ST-001-P01', {
    method: 'PATCH',
    body: JSON.stringify({ pricePerKwh: 20 })
  })).response.status, 409);
  const duplicate = await client.request('/api/sessions/start', {
    method: 'POST', body: JSON.stringify({ bookingId: firstBooking.body.booking.id })
  });
  assert.equal(duplicate.response.status, 409);
  assert.equal(app.locals.database.prepare("SELECT COUNT(*) AS count FROM charging_ports WHERE station_id = 'ST-001' AND status = 'Busy'").get().count, 2);

  setNow(slot.start.getTime() + 5 * 60000);
  const completed = await client.request(`/api/sessions/${firstSession.body.session.id}/complete`, { method: 'PATCH' });
  assert.equal(completed.response.status, 200);
  assert.equal(completed.body.session.durationMinutes, 5);
  assert.equal(completed.body.session.energyKwh, 9);
  assert.equal(completed.body.session.cost, 108);
  assert.equal(app.locals.database.prepare("SELECT COUNT(*) AS count FROM charging_ports WHERE station_id = 'ST-001' AND status = 'Busy'").get().count, 1);
  assert.equal(app.locals.database.prepare("SELECT status FROM bookings WHERE id = ?").get(firstBooking.body.booking.id).status, 'completed');
});

test('expired bookings are cancelled and cannot start sessions', async t => {
  const { app, client, setNow } = await setup(t);
  await client.register();
  const slot = futureSlot(2);
  const created = await book(client, slot);
  assert.equal(created.response.status, 201);
  setNow(slot.start.getTime() + 30 * 60000);
  const expired = await client.request('/api/sessions/start', {
    method: 'POST',
    body: JSON.stringify({ bookingId: created.body.booking.id })
  });
  assert.equal(expired.response.status, 409);
  assert.equal(app.locals.database.prepare('SELECT status FROM bookings WHERE id = ?').get(created.body.booking.id).status, 'cancelled');
});

test('operator APIs enforce role, validate updates, and write an audit event', async t => {
  const { app, client } = await setup(t);
  await client.register('Driver User', 'driver-role@example.test');
  assert.equal((await client.request('/api/operator/stations')).response.status, 403);
  const passwordHash = bcrypt.hashSync(PASSWORD, 4);
  app.locals.database.prepare(`
    INSERT INTO users(id, name, email, password_hash, role, created_at)
    VALUES ('operator-test', 'Operator User', 'operator@example.test', ?, 'operator', ?)
  `).run(passwordHash, new Date().toISOString());
  const operator = new ApiClient(client.baseUrl);
  await operator.csrf();
  const login = await operator.request('/api/auth/login', {
    method: 'POST', body: JSON.stringify({ email: 'operator@example.test', password: PASSWORD })
  });
  assert.equal(login.response.status, 200);
  assert.equal((await operator.request('/api/operator/stations')).response.status, 200);
  const invalid = await operator.request('/api/operator/ports/ST-001-P01', {
    method: 'PATCH', body: JSON.stringify({ powerKw: 900 })
  });
  assert.equal(invalid.response.status, 400);
  const updated = await operator.request('/api/operator/ports/ST-001-P01', {
    method: 'PATCH', body: JSON.stringify({ pricePerKwh: 15 })
  });
  assert.equal(updated.response.status, 200);
  await operator.request('/api/operator/ports/ST-001-P02', {
    method: 'PATCH', body: JSON.stringify({ status: 'Maintenance' })
  });
  await operator.request('/api/operator/stations/ST-001', {
    method: 'PATCH', body: JSON.stringify({ status: 'Maintenance' })
  });
  const maintenance = await operator.request('/api/stations/ST-001');
  assert.equal(maintenance.body.station.availablePorts, 0);
  await operator.request('/api/operator/stations/ST-001', {
    method: 'PATCH', body: JSON.stringify({ status: 'Available' })
  });
  const reopened = await operator.request('/api/stations/ST-001');
  assert.equal(reopened.body.station.status, 'Available');
  assert.equal(reopened.body.station.availablePorts, 5);
  assert.equal(app.locals.database.prepare("SELECT status FROM charging_ports WHERE id = 'ST-001-P02'").get().status, 'Maintenance');
  assert.equal(app.locals.database.prepare('SELECT COUNT(*) AS count FROM operator_audit').get().count, 4);
});
