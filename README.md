# ChargeFlow — EV Charging Platform

ChargeFlow is a full-stack EV charging platform designed to simplify the process of discovering charging stations, selecting chargers, booking time slots, and managing charging sessions.

The platform provides authenticated workflows for EV drivers and station operators, enabling users to explore charging stations, check availability, reserve charging slots, manage bookings, and track charging activities.

Developed using React.js, Node.js, Express.js, and MySQL in the internship implementation, ChargeFlow focuses on REST API development, authentication, role-based authorization, server-side validation, booking-conflict prevention, and charging-session management.

---

## Key Features

### 1. Charging Station Discovery
- Browse available EV charging stations.
- Search stations by name, city, or address.
- Filter stations based on availability and operational status.
- View station information, including charging power, connector type, pricing, and available charging ports.
- Select suitable charging stations based on availability and charging requirements.

### 2. Charger Selection and Slot Booking
- Select a charging station and preferred charger.
- Choose a booking date, start time, and charging duration.
- Support booking durations of 30, 60, 90, and 120 minutes in the public demonstration.
- Validate booking requests on the server side.
- Prevent duplicate confirmed bookings and conflicting reservations.
- View booking history and manage existing reservations.
- Support booking cancellation.

### 3. Authentication and Authorization
- Implement user registration and login.
- Use JSON Web Tokens (JWT) for authentication.
- Implement password hashing using bcryptjs.
- Support role-based authorization for drivers and station operators.
- Protect restricted API endpoints through server-side authentication and authorization checks.

### 4. Booking Conflict Prevention
- Validate station availability before confirming reservations.
- Verify booking date, time, and duration.
- Reject duplicate confirmed bookings.
- Apply time-based booking validation to prevent overlapping reservations.
- Enforce booking rules through backend business logic rather than relying only on frontend validation.

### 5. Charging Session Management
- Support authenticated charging-session initiation.
- Prevent drivers from maintaining multiple active charging sessions simultaneously.
- Update station availability when a charging session begins.
- Track charging-session duration and energy consumption.
- Calculate charging costs.
- Manage charging-session completion and restore station availability.

### 6. User Dashboard and Notifications
- Display booking information and charging-session status.
- Maintain booking and charging-session history.
- Track total energy consumption.
- Generate notifications for account registration, booking confirmation, cancellation, and charging-session events.
- Allow users to mark notifications as read.

### 7. Station Operator Management
- Provide station inventory management functionality.
- Update station status and charging availability.
- Manage charging power, connector details, and pricing.
- Restrict operator-specific operations through role-based authorization.

---

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | React.js, React Router, HTML5, CSS3, JavaScript |
| Backend | Node.js, Express.js |
| Database | MySQL |
| Authentication | JWT |
| Password Security | bcryptjs |
| Data Handling | JSON-based persistence in public demo |
| API Architecture | REST APIs |
| Development Tools | Git, GitHub, VS Code, Postman |

### Implementation Details

The internship implementation follows a React.js, Node.js, Express.js, and MySQL-based full-stack architecture.

The current standalone public GitHub demonstration uses HTML, CSS, JavaScript, Node.js, Express.js, JWT authentication, bcryptjs, and JSON-file persistence through `data/db.json`.

The repository also includes a MySQL-oriented relational schema in `database_schema.sql`, representing the broader application data model.

---

## System Architecture

The internship implementation follows a three-tier application architecture.

```text
             USER INTERFACE
                    |
              React.js
                    |
               REST APIs
                    |
           Node.js / Express.js
                    |
       +------------+------------+
       |            |            |
 Authentication  Booking     Session
    & RBAC        Logic      Management
       |            |            |
       +------------+------------+
                    |
                MySQL
                    |
          Application Records
```

The public demonstration uses a standalone JavaScript frontend and JSON-file persistence instead of the React/MySQL runtime.

---

## Core Application Workflows

### 1. User Authentication

1. A user submits registration or login credentials.
2. The backend validates the submitted information.
3. Registration checks for duplicate email addresses.
4. Passwords are hashed using bcryptjs.
5. The system generates a JWT after successful authentication.
6. Protected API endpoints verify the authenticated user's identity and role.

### 2. Charging Station Discovery

1. The user accesses the charging station interface.
2. The application retrieves station information.
3. Users can search and filter charging stations.
4. Station details and charging availability are displayed.
5. The user selects a suitable station and charger.

### 3. Booking Workflow

1. The authenticated driver selects a charging station.
2. The driver chooses a date, time, and booking duration.
3. The backend validates the booking request.
4. Station availability and existing confirmed bookings are checked.
5. Conflicting or invalid requests are rejected.
6. A valid booking is stored and a confirmation notification is generated.

### 4. Charging Session Workflow

When a charging session starts:

1. Authenticate the driver.
2. Check for an existing active charging session.
3. Verify station availability.
4. Update station and charging-port status.
5. Create an active charging session.

When a session is completed:

1. Calculate charging duration.
2. Calculate energy consumption.
3. Calculate charging cost.
4. Update the session status to completed.
5. Restore station availability.
6. Generate a completion notification.

---

## REST API Overview

The backend exposes REST endpoints for authentication, station discovery, booking management, charging sessions, notifications, and operator operations.

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | Check API health |
| POST | `/api/auth/register` | Register a new user |
| POST | `/api/auth/login` | Authenticate a user |
| GET | `/api/stations` | Retrieve and filter stations |
| GET | `/api/stations/:id` | Retrieve station details |
| GET | `/api/dashboard` | Retrieve user dashboard data |
| POST | `/api/bookings` | Create a charging reservation |
| PATCH | `/api/bookings/:id/cancel` | Cancel a booking |
| POST | `/api/sessions/start` | Start a charging session |
| PATCH | `/api/sessions/:id/complete` | Complete a charging session |
| PATCH | `/api/notifications/:id/read` | Mark a notification as read |
| GET | `/api/operator/stations` | Retrieve operator station inventory |
| PATCH | `/api/operator/stations/:id` | Update station information |

---

## Database Design

The broader relational database design models the following entities:

| Entity | Description |
|---|---|
| Users | User accounts and authentication information |
| Vehicles | Vehicles associated with users |
| Stations | Charging station information |
| Charging Points | Charger specifications and availability |
| Bookings | Charging slot reservations |
| Charging Sessions | Charging activity and session information |
| Payments | Payment-related records |

### Entity Relationships

```text
Users
  |
  +---- Vehicles
  |
  +---- Bookings
           |
           +---- Charging Sessions
           |
           +---- Payments

Stations
  |
  +---- Charging Points
             |
             +---- Bookings
```

The MySQL schema uses relational keys to represent connections between users, stations, chargers, bookings, and charging sessions.

---

## Validation and Business Rules

The application implements server-side validation to maintain consistent booking and charging workflows.

Important validation rules include:

- Reject duplicate user registrations.
- Reject invalid authentication credentials.
- Require authenticated access for protected operations.
- Restrict operator operations to authorized users.
- Reject bookings for unavailable charging stations.
- Validate supported booking durations.
- Prevent duplicate confirmed bookings.
- Prevent multiple active charging sessions for the same driver.
- Verify session ownership before completion.
- Restrict notification updates to the respective user.

---

## Testing and API Validation

The internship implementation includes end-to-end API testing and validation of important application workflows.

Key validation scenarios include:

- User registration and authentication.
- Invalid credentials and unauthorized requests.
- Station availability checks.
- Booking creation and cancellation.
- Duplicate and conflicting booking prevention.
- Charging-session initiation and completion.
- Energy and cost calculations.
- Driver and operator authorization checks.

Postman is used as part of the API development and validation workflow.

---

## Getting Started

The following instructions are for the current standalone public GitHub demonstration.

### Prerequisites

- Node.js 18 or newer.
- npm.
- Git.

The public demonstration uses JSON-file persistence and does not require an external MySQL server.

### 1. Clone the Repository

```bash
git clone https://github.com/shivanshcollege2-lang/ChargeFlow.git

cd ChargeFlow
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Start the Application

```bash
npm start
```

### 4. Access the Application

Application URL:

```text
http://localhost:5000
```

### 5. Verify Backend Availability

```text
http://localhost:5000/api/health
```

---

## Project Highlights

ChargeFlow demonstrates practical software development concepts through:

- Full-stack application development.
- React.js frontend development in the internship implementation.
- REST API development using Node.js and Express.js.
- JWT-based authentication.
- Role-based authorization.
- MySQL database integration in the internship implementation.
- Server-side request validation.
- Booking and reservation management.
- Time-based booking-conflict prevention.
- Charging-session lifecycle management.
- API integration and end-to-end testing.

---

## Future Enhancements

Potential improvements for the platform include:

- Real-time charging station availability.
- Stronger concurrency control for simultaneous reservations.
- Payment gateway integration.
- Map-based charging station discovery.
- Automated booking expiration.
- Enhanced audit logging.
- Background notification processing.
- Database indexing and query optimization.
- Automated security and integration testing.

---

**Project:** ChargeFlow — EV Charging Platform

**Repository:** [GitHub – ChargeFlow](https://github.com/shivanshcollege2-lang/ChargeFlow)
