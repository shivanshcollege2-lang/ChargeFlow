# ChargeFlow — EV Charging Platform

ChargeFlow is an EV charging discovery and booking demonstration built with a lightweight JavaScript frontend and a Node.js/Express backend. It lets users browse charging stations, create an account, reserve a charging slot, start and complete a simulated charging session, and review booking and notification information.

**Important implementation distinction:** this public repository contains a standalone HTML, CSS, and JavaScript frontend served by Express, with JSON-file persistence. It does not currently contain the separate React/MySQL implementation described in the broader internship project concept. The `database_schema.sql` file is a relational schema reference; the running public demo uses `data/db.json`.

## Key Features

### 1. Charging Station Discovery

- Browse the available station records.
- Search stations by name, city, or address.
- Filter stations by status.
- View station information such as charging power, connector type, pricing, and port availability.

### 2. User Authentication

- Register a driver account.
- Log in using email and password.
- Hash passwords with `bcryptjs` before storing account records.
- Issue JWTs for authenticated API operations.
- Protect dashboard, booking, session, and notification endpoints with bearer-token authentication.

Public registration creates driver accounts. Operator-specific endpoints are defined, but the public registration flow does not create operator accounts; an operator account must be provisioned separately before those endpoints can be exercised.

### 3. Charging Slot Booking

- Select a station, date, start time, and supported duration.
- Supports 30-, 60-, 90-, and 120-minute booking durations.
- Validates station availability and required booking fields on the server.
- Rejects a second confirmed booking for the same station, date, and exact start time.
- Allows a driver to cancel their own booking.

**Booking limitation:** the current duplicate check compares the exact station, date, and start time. It does not yet calculate and reject every possible time-interval overlap between bookings with different start times and durations.

### 4. Charging Session Lifecycle

- Start a session for an available station.
- Prevent a driver from starting another session while they already have an active session.
- Update the station's displayed availability when a session starts and completes.
- Store session duration, estimated energy, and estimated cost.

**Simulation note:** energy usage is estimated in software using elapsed time; this project is not connected to physical charging equipment, a live station network, or a hardware energy meter. Session values are demonstration estimates, not real charging measurements.

### 5. Dashboard and Notifications

- Retrieve a driver's bookings, sessions, and notifications.
- Display session and booking information.
- Mark a driver's own notification as read.
- Store demo application records in the JSON data file.

### 6. Operator API Surface

- Includes protected endpoints for retrieving and updating station inventory for users with the `operator` role.
- Operator account provisioning is not exposed through the public driver-registration endpoint.

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | HTML5, CSS3, JavaScript |
| Backend | Node.js, Express.js |
| Authentication | JSON Web Tokens (JWT) |
| Password Hashing | bcryptjs |
| Data Persistence in Public Demo | JSON file (`data/db.json`) |
| API Architecture | REST APIs |
| Development Tools | Git, GitHub, VS Code |

The public demo does not currently run a React frontend or connect to MySQL. The repository's `database_schema.sql` is a reference schema and is not used by the `server.js` runtime.

## Application Architecture

```text
              Browser
                 |
       HTML / CSS / JavaScript
          served from public/
                 |
            HTTP / REST
                 |
          Node.js / Express
                 |
       +---------+----------+
       |         |          |
   JWT Auth   Booking    Session Logic
       |      Validation   & Estimates
       |         |          |
       +---------+----------+
                 |
           data/db.json
        Demo JSON Persistence
```

## Project Structure

```text
ChargeFlow/
├── data/
│   └── db.json
├── public/
│   ├── css/
│   │   └── style.css
│   ├── js/
│   │   ├── api.js
│   │   ├── auth.js
│   │   ├── book.js
│   │   ├── dashboard.js
│   │   └── home.js
│   ├── dashboard.html
│   ├── index.html
│   ├── login.html
│   └── register.html
├── database_schema.sql
├── package.json
├── package-lock.json
├── server.js
└── README.md
```

## Getting Started

### Prerequisites

- Node.js 18 or newer
- npm
- Git

### 1. Clone the Repository

```bash
git clone https://github.com/shivanshcollege2-lang/ChargeFlow.git
cd ChargeFlow
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure a JWT Secret

Set a private random secret before starting the application. Do not use the development fallback in `server.js` for a public or production deployment.

**Windows PowerShell:**

```powershell
$env:JWT_SECRET = "replace-with-a-long-random-secret"
$env:PORT = "5000"
npm start
```

**macOS / Linux:**

```bash
JWT_SECRET="replace-with-a-long-random-secret" PORT=5000 npm start
```

The server currently has a local-demo fallback if `JWT_SECRET` is not set. Replace that behavior with required environment configuration before treating the application as production-ready.

### 4. Open the Application

Visit:

```text
http://localhost:5000
```

Backend health endpoint:

```text
http://localhost:5000/api/health
```

## REST API Overview

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/health` | Check API availability |
| `POST` | `/api/auth/register` | Register a driver account |
| `POST` | `/api/auth/login` | Authenticate a user |
| `GET` | `/api/stations` | Search and filter stations |
| `GET` | `/api/stations/:id` | Retrieve a station |
| `GET` | `/api/dashboard` | Retrieve the authenticated driver's dashboard data |
| `POST` | `/api/bookings` | Create a booking |
| `PATCH` | `/api/bookings/:id/cancel` | Cancel an owned booking |
| `POST` | `/api/sessions/start` | Start a simulated charging session |
| `PATCH` | `/api/sessions/:id/complete` | Complete an owned active session |
| `PATCH` | `/api/notifications/:id/read` | Mark an owned notification as read |
| `GET` | `/api/operator/stations` | Retrieve station inventory for an operator role |
| `PATCH` | `/api/operator/stations/:id` | Update station fields for an operator role |

Authenticated endpoints expect an `Authorization: Bearer <token>` header.

## Data and Security Notes

- The public demo reads and writes application data in `data/db.json`.
- Use synthetic demo accounts and station records only. Do not commit real user information, personal email addresses, password hashes, or private application data to a public repository.
- Password hashing does not make it appropriate to publish real account records or password hashes.
- The JWT fallback secret in the current server is for local demonstration only. Use a strong secret from environment configuration and remove the fallback before deployment.
- JSON-file persistence is suitable only for a small local demonstration; it is not a concurrent, production-grade database.
- The application does not integrate a payment gateway or real charging hardware.

## Testing Status

This repository currently does not include a dedicated automated test suite. Validate the main user flows locally before relying on changes: registration, login, station search, booking creation/cancellation, session start/completion, and notification updates.

## Known Limitations and Future Improvements

- Replace JSON-file persistence with a database and add schema migrations.
- Add interval-based booking conflict checks, not just exact start-time matching.
- Add concurrency-safe booking transactions.
- Require secure environment-based secrets with no development fallback.
- Add automated API and frontend tests.
- Add an operator-account provisioning workflow and role-management controls.
- Integrate real station availability and charger telemetry only when a supported provider or hardware API is available.
- Add payment integration only with a properly secured payment provider.

## Author

**Shivansh Mittal**  
B.Tech — Computer Science and Engineering

**GitHub:** [shivanshcollege2-lang](https://github.com/shivanshcollege2-lang)

**Project Repository:** [ChargeFlow](https://github.com/shivanshcollege2-lang/ChargeFlow)
