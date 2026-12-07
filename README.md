# ChargeFlow – EV Charging Network

ChargeFlow is a full-stack EV charging network demo for station discovery, port reservations, simulated charging sessions, notifications, and operator station management. Its existing static HTML/CSS interface is served by an Express API; runtime data is stored in SQLite.

Charging is simulated in software. The project does not connect to physical chargers, measure delivered energy, process payments, or claim production deployment or uptime.

## Features

- Search and filter stations and inspect connector, power, price, and port availability.
- Register and authenticate drivers; public registration always creates a driver.
- Reserve a port for a validated 30, 60, 90, or 120-minute time slot.
- Start and complete a session only through an owned, valid booking.
- Display a user’s bookings, charging sessions, and notifications.
- Restrict station and port management to provisioned operators, with an audit record for each change.
- Persist application records in SQLite with foreign keys, constraints, indexes, and a versioned schema migration.

## Technology and architecture

- Node.js 22+, Express 4, SQLite via `better-sqlite3`, bcryptjs, JSON Web Tokens, Helmet, and express-rate-limit.
- Browser UI: static HTML, CSS, and vanilla JavaScript; API data is rendered with DOM nodes and `textContent`.

```text
Browser (HTML/CSS/JS)
        │ same-origin JSON API; HttpOnly session cookie + CSRF token
        ▼
Express (validation, authentication, authorization, rate limits, errors)
        │ parameterized statements / immediate transactions
        ▼
SQLite (users, stations, charging_ports, bookings, charging_sessions,
        notifications, auth_tokens, operator_audit)
```

`src/database.js` initializes the SQLite connection, enables foreign keys/WAL/busy timeout, applies versioned migrations using `PRAGMA user_version`, and seeds synthetic stations idempotently. `database_schema.sql` is a reference for the runtime schema; the migration code is authoritative.

### Data model

- **Users** have unique case-insensitive email addresses, bcrypt password hashes, and driver/operator roles.
- **Stations** own individual **charging_ports**, each with its own connector, power, price, and status.
- **Bookings** belong to one user and station/port and retain start/end timestamps and lifecycle state.
- **Charging sessions** uniquely reference a booking and its user, station, and port.
- **Notifications** are user-owned; **auth_tokens** record expiry/revocation; **operator_audit** records before/after changes.

## Authentication and authorization

Passwords require 12–72 UTF-8 bytes and upper-case, lower-case, numeric, and symbol characters. Passwords are hashed with bcrypt; successful authentication creates a short-lived, revocable JWT in a same-site, HttpOnly cookie. Mutating requests require a double-submit CSRF token. Authentication requests are rate limited and Helmet supplies security headers. Drivers cannot call operator APIs, and user-owned records are scoped to the authenticated user.

Create operators only through the explicit provisioning script; public registration ignores any submitted role:

```powershell
$env:OPERATOR_PROVISIONING = "I_UNDERSTAND"
$env:OPERATOR_NAME = "Demo Operator"
$env:OPERATOR_EMAIL = "operator@example.test"
$env:OPERATOR_PASSWORD = "Use-A-Unique-Strong-Password1!"
node --env-file=.env scripts/provision-operator.js
```

Do not use the example credentials or commit real credentials.

## Booking and charging workflow

```text
Station discovery → reserve an available port → validate booking ownership/time
→ allocate the reserved port → start a session → complete the session
→ update booking/session/port atomically → calculate simulated energy and cost
```

Booking overlap is tested using `existing.start < new.end AND existing.end > new.start`, so adjacent reservations are permitted. Availability checks and inserts run in an immediate SQLite transaction. Sessions cannot start before their booking or occupy a port that is unavailable. Completion updates the session, booking, and associated port together.

Simulation assumptions: energy is calculated as `port power (kW) × elapsed session time (hours) × 0.9 efficiency`; cost is simulated energy multiplied by the port’s price per kWh. The 0.9 efficiency factor is a fixed demo assumption, not a physical measurement. This is not a meter reading or billing integration.

## API

All responses are JSON for `/api/*`; unknown API routes return 404.

| Method | Endpoint | Access |
| --- | --- | --- |
| GET | `/api/health` | Public health/database check |
| GET | `/api/csrf` | Public CSRF token |
| POST | `/api/auth/register` | Public, rate-limited; creates driver |
| POST | `/api/auth/login` | Public, rate-limited |
| POST | `/api/auth/logout` | Authenticated |
| GET | `/api/stations` | Public station list/search |
| GET | `/api/stations/:id` | Public station and ports |
| GET | `/api/dashboard` | Authenticated, own records |
| POST | `/api/bookings` | Authenticated, own reservation |
| PATCH | `/api/bookings/:id/cancel` | Authenticated, booking owner |
| POST | `/api/sessions/start` | Authenticated, booking owner |
| PATCH | `/api/sessions/:id/complete` | Authenticated, session owner |
| PATCH | `/api/notifications/:id/read` | Authenticated, notification owner |
| GET | `/api/operator/stations` | Operator |
| PATCH | `/api/operator/stations/:id` | Operator |
| PATCH | `/api/operator/ports/:id` | Operator |

Mutating routes use the CSRF token returned by `/api/csrf`; the browser client handles this automatically.

## Install and run

Requirements: Node.js 22 or newer and npm.
On Windows, if npm cannot use a compatible prebuilt SQLite binary for your Node.js version, install Visual Studio Build Tools with the **Desktop development with C++** workload so `better-sqlite3` can build.

```powershell
npm ci
Copy-Item .env.example .env
```

Replace `JWT_SECRET` in `.env` with a unique random value of at least 32 characters. Keep `.env` private; it is ignored by Git.

```powershell
npm start
```

Open `http://localhost:5000`. The first run creates `data/chargeflow.sqlite`, applies migrations, and inserts synthetic demo stations. Configure `DB_PATH` to use another database file. To initialize from scratch, remove only the configured local SQLite database while the server is stopped.

### Explicit legacy JSON import

Legacy data is never imported automatically. Review and back up the source file, configure `DB_PATH`, then explicitly run:

```powershell
node --env-file=.env scripts/import-json.js --source C:\path\to\reviewed-legacy-data.json --confirm
```

The importer accepts only bcrypt-hashed users and valid linked bookings/notifications. It intentionally does not import unlinked legacy sessions. Review the summary and skipped-record count before using the target database.

## Database migrations

Migrations are versioned in `src/database.js` through SQLite’s `PRAGMA user_version`; each version applies once inside a transaction. Foreign keys are enabled on every connection. SQL statements use prepared, parameterized queries. WAL, a busy timeout, and immediate write transactions protect availability checks and related state updates from conflicting requests. The current schema version is 1.

## Tests and CI

```powershell
npm test
```

Tests use isolated temporary SQLite files and synthetic accounts. They cover authentication/CSRF/revocation, access control, ownership, station/operator permissions, booking validation/overlaps/concurrency/cancellation, simultaneous port sessions, session completion, cost/energy calculation, notifications, and API error/security headers. GitHub Actions runs `npm ci` and `npm test` on pushes and pull requests.

## Known limitations

- Charging energy and cost are estimates from a fixed simulation formula; no charger hardware or meter data is integrated.
- There is no payment provider, vehicle/charger protocol, deployment configuration, or production availability evidence.
- SQLite is suitable for this demo’s single-service deployment model; a horizontally scaled service may require a client/server database and coordinated distributed locking.
- Dates are interpreted in the server’s local timezone; the API does not provide timezone selection.
