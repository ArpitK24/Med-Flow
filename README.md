# Amrutam Telemedicine

Production-grade telemedicine backend system built for scale — designed to handle **100,000 daily consultations** with reliability, security, and full observability.

---

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Prerequisites](#prerequisites)
- [Quick Start](#quick-start)
  - [1. Clone and Install](#1-clone-and-install)
  - [2. Setup Environment](#2-setup-environment)
  - [3. Start Infrastructure (Docker)](#3-start-infrastructure-docker)
  - [4. Run Migrations](#4-run-migrations)
  - [5. Seed Database](#5-seed-database)
  - [6. Start Development Server](#6-start-development-server)
  - [7. Access API Docs](#7-access-api-docs)
- [Docker Development (Full Stack)](#docker-development-full-stack)
- [Project Structure](#project-structure)
- [API Endpoints](#api-endpoints)
  - [Auth](#auth)
  - [Users](#users)
  - [Doctors](#doctors)
  - [Bookings](#bookings)
  - [Consultations](#consultations)
  - [Prescriptions](#prescriptions)
  - [Search](#search)
  - [Admin](#admin)
  - [Health](#health)
- [Testing](#testing)
- [CI/CD](#cicd)
- [Security](#security)
- [Observability](#observability)
- [Environment Variables](#environment-variables)
- [Scripts](#scripts)
- [License](#license)

---

## Overview

Amrutam Telemedicine is a backend platform that powers the full lifecycle of online medical consultations — from patient registration and doctor discovery through appointment booking, live consultations, and electronic prescriptions. It is engineered with production hardening in mind: saga-based booking transactions, idempotency keys on every write endpoint, TOTP multi-factor authentication, role-based access control, comprehensive audit trails, and OpenTelemetry-based observability from day one.

**Target throughput:** 100,000 consultations per day.

---

## Architecture

The system follows a modular monolith architecture with clear domain boundaries. Each feature is encapsulated in its own NestJS module with dedicated service, controller, and DTO layers. Cross-cutting concerns (auth, audit, caching, rate limiting) are implemented as global guards, interceptors, and middleware.

Key architectural patterns:

- **Saga pattern** with compensating transactions for booking (slot reservation, payment, notification)
- **CQRS** via `@nestjs/cqrs` for separating command and query flows
- **Repository-less Prisma** — Prisma Client is injected directly for type-safe data access
- **BullMQ** for asynchronous job processing (audit log writes, notifications)
- **Redis** as both cache store and BullMQ message broker

For the full architecture document including diagrams, data flow, and deployment topology, see [`docs/architecture.md`](docs/architecture.md).

---

## Features

- **User authentication** — JWT access/refresh token pairs with TOTP-based multi-factor authentication (MFA) and role-based access control (RBAC) with four roles: `PATIENT`, `DOCTOR`, `ADMIN`, `SUPER_ADMIN`
- **Doctor profiles and availability management** — Specialisations, license verification, ratings, and granular time-slot management
- **Appointment booking with saga pattern** — Multi-step booking orchestrates slot reservation, payment processing, and notification dispatch; automatic compensating transactions roll back on any step failure
- **Consultation lifecycle** — Full state machine: `SCHEDULED` → `IN_PROGRESS` → `COMPLETED` (with `CANCELLED` and `NO_SHOW` branches)
- **Electronic prescriptions** — Structured medication arrays (name, dosage, frequency, duration, instructions) linked to consultations
- **Search and filtering with Redis caching** — Doctor search by specialisation, availability, and rating; patient search for admin use; cached results with configurable TTL
- **Admin analytics dashboard** — Revenue aggregation, consultation statistics, and top-doctor leaderboards with date-range filtering
- **Comprehensive audit trail** — Every mutation (create, update, delete) and security event (login, MFA toggle, role change) is recorded with actor, IP, user-agent, and payload
- **Async job processing** — BullMQ queues for audit log persistence and notification dispatch, with exponential backoff and dead-letter handling
- **Rate limiting and idempotency** — Global `@nestjs/throttler` guard; `X-Idempotency-Key` header support on write endpoints to prevent duplicate submissions
- **Full observability** — OpenTelemetry auto-instrumentation exporting traces to Jaeger, metrics to Prometheus, and structured JSON logs via Winston (with optional Loki transport)

---

## Tech Stack

| Technology             | Version   | Purpose                                    |
| ---------------------- | --------- | ------------------------------------------ |
| **NestJS**             | 10.x      | Progressive Node.js framework              |
| **TypeScript**         | 5.6.x     | Type-safe application development          |
| **PostgreSQL**         | 16        | Primary relational database                |
| **Prisma ORM**         | 5.22.x    | Type-safe database client and migrations   |
| **Redis**              | 7         | Caching, session store, and BullMQ broker  |
| **BullMQ**             | 5.15.x    | Persistent job queues for async processing |
| **OpenTelemetry**      | 0.55.x    | Distributed tracing and metrics export     |
| **Passport + JWT**     | 0.7.x     | Authentication strategy                    |
| **otplib**             | 12.x      | TOTP multi-factor authentication           |
| **Winston**            | 3.15.x    | Structured logging (console + optional Loki) |
| **Prometheus**         | latest    | Metrics scraping and storage               |
| **Grafana**            | latest    | Observability dashboards                   |
| **Jaeger**             | latest    | Distributed trace visualisation            |

---

## Prerequisites

- **Node.js** >= 20 (LTS recommended)
- **Docker** & **Docker Compose** (for local infrastructure)
- **PostgreSQL 16+** (or use the provided Docker container)

---

## Quick Start

### 1. Clone and Install

```bash
git clone <repo-url>
cd amrutam-telemedicine
npm install
```

### 2. Setup Environment

```bash
cp .env.example .env
# Edit .env with your values
```

### 3. Start Infrastructure (Docker)

```bash
docker compose -f docker/docker-compose.yml up -d postgres redis
```

### 4. Run Migrations

```bash
npx prisma migrate dev --name init
npx prisma generate
```

### 5. Seed Database

```bash
npx prisma db seed
```

### 6. Start Development Server

```bash
npm run start:dev
```

### 7. Access API Docs

Swagger UI is available at **http://localhost:3000/api/docs** (only in non-production environments).

---

## Docker Development (Full Stack)

Spin up the entire stack — application, PostgreSQL, Redis, Jaeger, Prometheus, and Grafana — with a single command:

```bash
docker compose -f docker/docker-compose.yml up -d
```

| Service          | URL                                  | Description                  |
| ---------------- | ------------------------------------ | ---------------------------- |
| **API**          | http://localhost:3000                | NestJS application           |
| **Grafana**      | http://localhost:3001                | Dashboards (`admin` / `admin`) |
| **Jaeger UI**    | http://localhost:16686               | Distributed trace explorer   |
| **Prometheus**   | http://localhost:9090                | Metrics browser              |
| **PostgreSQL**   | localhost:5432                       | Database                     |
| **Redis**        | localhost:6379                       | Cache and job broker         |

---

## Project Structure

```
src/
├── main.ts                              # Bootstrap — OTEL, Winston, Swagger, CORS, security headers
├── app.module.ts                        # Root module — wires all feature and infrastructure modules
│
├── config/                              # Typed configuration factories
│   ├── app.config.ts                    #   App-level settings (port, prefix, CORS)
│   ├── jwt.config.ts                    #   JWT secret and expiry configuration
│   ├── redis.config.ts                  #   Redis connection settings
│   └── throttle.config.ts              #   Rate-limiting TTL and limit
│
├── prisma/                              # Prisma ORM integration
│   ├── prisma.module.ts                 #   Global PrismaModule
│   └── prisma.service.ts               #   Extended PrismaService (connection lifecycle)
│
├── health/                              # Health and readiness probes
│   ├── health.module.ts
│   └── health.controller.ts            #   /health, /ready, /live endpoints
│
├── auth/                                # Authentication & MFA
│   ├── auth.module.ts
│   ├── auth.controller.ts              #   Register, login, refresh, logout, MFA, password change
│   ├── auth.service.ts                 #   JWT issuance, bcrypt hashing, TOTP management
│   ├── guards/
│   │   └── jwt-auth.guard.ts           #   JWT-based route guard
│   ├── strategies/
│   │   └── jwt.strategy.ts             #   Passport JWT strategy
│   └── dto/                            #   Request DTOs (register, login, refresh, MFA, password)
│
├── user/                                # User and profile management
│   ├── user.module.ts
│   ├── user.controller.ts              #   Get/update profile, list users, deactivate, role change
│   ├── user.service.ts
│   └── dto/
│
├── doctor/                              # Doctor profiles and availability
│   ├── doctor.module.ts
│   ├── doctor.controller.ts            #   List/search doctors, get profile, manage availability
│   ├── doctor.service.ts
│   └── dto/
│
├── booking/                             # Appointment booking (saga pattern)
│   ├── booking.module.ts
│   ├── booking.controller.ts           #   Create booking, list bookings, cancel booking
│   ├── booking.service.ts
│   ├── booking.saga.ts                 #   Saga orchestrator with compensating transactions
│   └── dto/
│
├── consultation/                        # Consultation lifecycle
│   ├── consultation.module.ts
│   ├── consultation.controller.ts      #   Start, end, and retrieve consultations
│   ├── consultation.service.ts
│   └── dto/
│
├── prescription/                        # Electronic prescriptions
│   ├── prescription.module.ts
│   ├── prescription.controller.ts      #   Create, get, and update prescriptions
│   ├── prescription.service.ts
│   └── dto/                            #   Medication sub-DTOs
│
├── search/                              # Cached search
│   ├── search.module.ts
│   ├── search.controller.ts            #   Search doctors and patients
│   ├── search.service.ts               #   Redis-backed caching layer
│   └── dto/
│
├── admin/                               # Admin analytics
│   ├── admin.module.ts
│   ├── admin.controller.ts             #   Dashboard, revenue, consultation stats
│   ├── admin.service.ts
│   └── dto/
│
├── audit/                               # Audit trail
│   ├── audit.module.ts
│   ├── audit.service.ts                #   Query audit logs
│   ├── audit.interceptor.ts            #   Auto-logs mutations via interceptor
│   └── dto/
│
├── jobs/                                # BullMQ async processors
│   ├── jobs.module.ts
│   └── processors/
│       ├── audit.processor.ts          #   Persists audit events from queue
│       └── notification.processor.ts   #   Dispatches email/push notifications
│
└── common/                              # Shared utilities
    ├── common.module.ts
    ├── decorators/
    │   ├── idempotency.decorator.ts    #   @Idempotency() endpoint decorator
    │   ├── roles.decorator.ts          #   @Roles() RBAC decorator
    │   └── custom-decorators.ts        #   Custom parameter decorators
    ├── guards/
    │   ├── idempotency.guard.ts        #   Deduplicates requests by X-Idempotency-Key
    │   └── roles.guard.ts             #   Enforces @Roles() requirements
    ├── interceptors/
    │   ├── logging.interceptor.ts      #   Request/response logging
    │   └── response-transform.interceptor.ts  # Standardises API response envelope
    ├── filters/
    │   └── all-exceptions.filter.ts    #   Global exception handler
    ├── pipes/
    │   └── custom-validators.ts        #   Reusable validation pipes and constraints
    ├── dto/
    │   └── pagination.dto.ts           #   PaginatedQueryDto (page, limit, sortBy, sortOrder)
    └── interfaces/
        └── index.ts                    #   Shared TypeScript interfaces
```

---

## API Endpoints

All endpoints are prefixed with `/api/v1`. Authentication is required for all endpoints except health probes and registration/login.

### Auth

| Method | Endpoint                   | Description                      | Auth |
| ------ | -------------------------- | -------------------------------- | ---- |
| POST   | `/auth/register`           | Register a new user              | No   |
| POST   | `/auth/login`              | Authenticate and receive tokens  | No   |
| POST   | `/auth/refresh`            | Refresh access token             | No   |
| POST   | `/auth/logout`             | Invalidate refresh token         | Yes  |
| PATCH  | `/auth/password`           | Change password                  | Yes  |
| POST   | `/auth/mfa/enable`         | Generate TOTP secret and QR code | Yes  |
| POST   | `/auth/mfa/verify-setup`   | Verify TOTP code to activate MFA | Yes  |
| POST   | `/auth/mfa/disable`        | Disable MFA for the account      | Yes  |

### Users

| Method | Endpoint                | Description                      | Auth       |
| ------ | ----------------------- | -------------------------------- | ---------- |
| GET    | `/users/me`             | Get current user profile         | Yes        |
| PATCH  | `/users/me/profile`     | Update current user profile      | Yes        |
| GET    | `/users`                | List users (paginated, filtered) | Admin      |
| PATCH  | `/users/:id/deactivate` | Deactivate a user account        | Admin      |
| PATCH  | `/users/:id/role`       | Change a user's role             | Super Admin|

### Doctors

| Method | Endpoint                  | Description                          | Auth  |
| ------ | ------------------------- | ------------------------------------ | ----- |
| GET    | `/doctors`                | List doctors with filters & pagination| Yes   |
| GET    | `/doctors/:id`            | Get doctor profile by ID             | Yes   |
| GET    | `/doctors/:id/availability`| Get availability slots for a doctor  | Yes   |
| PATCH  | `/doctors/me/profile`     | Update own doctor profile            | Doctor|

### Bookings

| Method | Endpoint              | Description                      | Auth    |
| ------ | --------------------- | -------------------------------- | ------- |
| POST   | `/bookings`           | Create a new booking (saga)      | Patient |
| GET    | `/bookings`           | List bookings for current user   | Yes     |
| GET    | `/bookings/:id`       | Get booking details              | Yes     |
| POST   | `/bookings/:id/cancel`| Cancel a booking                 | Yes     |

### Consultations

| Method | Endpoint                    | Description                        | Auth     |
| ------ | --------------------------- | ---------------------------------- | -------- |
| POST   | `/consultations/:id/start`  | Start a consultation               | Doctor   |
| POST   | `/consultations/:id/end`    | End a consultation                 | Doctor   |
| GET    | `/consultations/:id`        | Get consultation details           | Yes      |

### Prescriptions

| Method | Endpoint              | Description                      | Auth   |
| ------ | --------------------- | -------------------------------- | ------ |
| POST   | `/prescriptions`      | Create a prescription            | Doctor |
| GET    | `/prescriptions/:id`  | Get prescription by ID           | Yes    |
| PATCH  | `/prescriptions/:id`  | Update a prescription            | Doctor |

### Search

| Method | Endpoint              | Description                          | Auth  |
| ------ | --------------------- | ------------------------------------ | ----- |
| GET    | `/search/doctors`     | Search doctors by specialisation, etc.| Yes  |
| GET    | `/search/patients`    | Search patients by name or email      | Admin |

### Admin

| Method | Endpoint                       | Description                      | Auth  |
| ------ | ------------------------------ | -------------------------------- | ----- |
| GET    | `/admin/dashboard`              | Admin dashboard overview         | Admin |
| GET    | `/admin/revenue`                | Revenue analytics by date range  | Admin |
| GET    | `/admin/consultations/stats`    | Consultation statistics          | Admin |

### Health

| Method | Endpoint    | Description                          | Auth |
| ------ | ----------- | ------------------------------------ | ---- |
| GET    | `/health`   | Basic liveness check                 | No   |
| GET    | `/ready`    | Readiness probe (DB, Redis, BullMQ)  | No   |
| GET    | `/live`     | Liveness probe (lightweight)         | No   |

---

## Testing

### Unit Tests

```bash
npm test
```

### E2E Tests

Requires running PostgreSQL and Redis instances:

```bash
docker compose -f docker/docker-compose.yml up -d postgres redis
npm run test:e2e
```

### All Tests with Coverage

```bash
npm run test:all
```

Test files are organised under `test/`:

```
test/
├── unit/
│   ├── auth.service.spec.ts
│   ├── booking.saga.spec.ts
│   ├── consultation.service.spec.ts
│   ├── doctor.service.spec.ts
│   ├── prescription.service.spec.ts
│   └── user.service.spec.ts
├── e2e/
│   ├── jest-e2e.config.ts
│   ├── auth.e2e-spec.ts
│   └── booking.e2e-spec.ts
└── helpers/
    └── test-utils.ts
```

---

## CI/CD

The project uses **GitHub Actions** with two pipelines:

### CI Pipeline (`.github/workflows/ci.yml`)

Triggered on every push to `main`/`develop` and on all pull requests. Runs in parallel:

1. **Lint** — ESLint with auto-fix
2. **Unit Tests** — Jest with coverage report upload
3. **E2E Tests** — PostgreSQL and Redis service containers; full migration + test suite
4. **Build** — TypeScript compilation and artifact upload
5. **Security Audit** — `npm audit --audit-level=high` + Prisma schema validation
6. **Docker Build** — Multi-stage build with GHCR push on `main`

### CD Pipeline (`.github/workflows/cd.yml`)

Triggered on version tags (`v*`) or manual `workflow_dispatch`. Builds and pushes a Docker image tagged with the semantic version, then deploys to the selected environment (staging or production).

For full workflow definitions, see [`.github/workflows/`](.github/workflows/).

---

## Security

This project is built with defense-in-depth principles. Key security measures include:

- **OWASP Top 10 mitigations** — Input validation (class-validator), parameterised queries (Prisma), CORS allowlisting, security headers, and no `X-Powered-By` exposure
- **Multi-factor authentication** — TOTP-based MFA via `otplib` with QR code provisioning
- **Role-based access control** — Four-tier RBAC (`PATIENT`, `DOCTOR`, `ADMIN`, `SUPER_ADMIN`) enforced via custom guards
- **Encryption at rest** — AES-256-GCM encryption for sensitive fields
- **Audit logging** — Every mutation and auth event is recorded with actor identity, IP address, user-agent, and request/response payloads
- **Password security** — bcrypt hashing with configurable cost factor; account lockout after failed attempts
- **Rate limiting** — Global throttle guard (100 requests/60s default)
- **Idempotency** — `X-Idempotency-Key` header support prevents duplicate writes on network retries
- **Security headers** — `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, CSP, and HSTS in production
- **Non-root Docker** — Production container runs as an unprivileged user

For the complete security checklist, see [`docs/security-checklist.md`](docs/security-checklist.md).
For the threat model, see [`docs/threat-model.md`](docs/threat-model.md).

---

## Observability

The system provides three pillars of observability out of the box:

### Metrics

OpenTelemetry SDK exports Prometheus-compatible metrics on **port 9464** (`OTEL_METRICS_PROMETHEUS_PORT`). Scrape target configured in [`docker/prometheus.yml`](docker/prometheus.yml).

Key metrics include HTTP request latency, error rates, and custom business metrics.

### Traces

OpenTelemetry auto-instrumentation captures distributed traces and exports them via OTLP/gRPC to the collector. Explore traces in the **Jaeger UI** at http://localhost:16686.

### Logs

Winston outputs structured JSON logs to the console (and optionally to **Loki** when `LOKI_URL` is set). Each log entry includes `service`, `environment`, `timestamp`, `level`, and `message` fields.

### Dashboards

**Grafana** at http://localhost:3001 provides pre-configured dashboards for:
- HTTP request rates and latency percentiles
- Error rate tracking
- BullMQ queue depths (active, waiting, failed)
- Database query performance

---

## Environment Variables

All configuration is managed through environment variables. A complete template is provided in [`.env.example`](.env.example).

| Variable                       | Description                                        | Default                          |
| ------------------------------ | -------------------------------------------------- | -------------------------------- |
| `NODE_ENV`                     | Application environment                            | `development`                    |
| `PORT`                         | HTTP listen port                                   | `3000`                           |
| `API_PREFIX`                   | Global API route prefix                            | `api/v1`                         |
| `DATABASE_URL`                 | PostgreSQL connection string (pool)                | —                                |
| `DATABASE_DIRECT_URL`          | PostgreSQL connection string (single connection)    | —                                |
| `REDIS_HOST`                   | Redis server hostname                              | `localhost`                      |
| `REDIS_PORT`                   | Redis server port                                  | `6379`                           |
| `REDIS_PASSWORD`               | Redis password (optional)                          | —                                |
| `JWT_ACCESS_SECRET`            | Secret for signing access tokens (min 32 chars)    | —                                |
| `JWT_REFRESH_SECRET`           | Secret for signing refresh tokens (min 32 chars)   | —                                |
| `JWT_ACCESS_EXPIRY`            | Access token time-to-live                          | `15m`                            |
| `JWT_REFRESH_EXPIRY`           | Refresh token time-to-live                         | `7d`                             |
| `ENCRYPTION_KEY`               | AES-256-GCM key (64-char hex string)               | —                                |
| `MFA_ISSUER`                   | TOTP issuer name displayed in authenticator apps   | `Amrutam Telemedicine`           |
| `THROTTLE_TTL`                 | Rate limit window in seconds                       | `60`                             |
| `THROTTLE_LIMIT`               | Max requests per window                            | `100`                            |
| `CORS_ORIGINS`                 | Comma-separated allowed CORS origins               | `http://localhost:3001`          |
| `OTEL_SERVICE_NAME`            | OpenTelemetry service name                         | `amrutam-telemedicine`           |
| `OTEL_EXPORTER_OTLP_ENDPOINT`  | OTLP collector endpoint (traces)                   | `http://localhost:4318`          |
| `OTEL_METRICS_PROMETHEUS_PORT` | Prometheus metrics export port                     | `9464`                           |
| `LOG_LEVEL`                    | Winston log level                                  | `debug`                          |
| `LOKI_URL`                     | Loki push URL (optional, enables Loki transport)   | `http://localhost:3100`          |

---

## Scripts

| Script                  | Description                                            |
| ----------------------- | ------------------------------------------------------ |
| `npm run build`         | Compile TypeScript to `dist/`                          |
| `npm run start`         | Start the application (compiled)                       |
| `npm run start:dev`     | Start in watch mode (development)                      |
| `npm run start:debug`   | Start with --inspect flag for debugger attachment      |
| `npm run start:prod`    | Run compiled production build                          |
| `npm run lint`          | Run ESLint with auto-fix                               |
| `npm run format`        | Format code with Prettier                              |
| `npm test`              | Run unit tests (Jest)                                  |
| `npm run test:watch`    | Run unit tests in watch mode                           |
| `npm run test:cov`      | Run unit tests with coverage report                    |
| `npm run test:debug`    | Run tests with Node.js inspector                       |
| `npm run test:e2e`      | Run end-to-end tests                                   |
| `npm run test:all`      | Run both unit and E2E tests                            |
| `npm run prisma:generate`  | Generate the Prisma Client from schema               |
| `npm run prisma:migrate`   | Run pending database migrations (dev)                |
| `npm run prisma:migrate:deploy` | Apply migrations without interactive prompts (prod) |
| `npm run prisma:seed`      | Seed the database with sample data                   |
| `npm run prisma:studio`    | Open Prisma Studio (database GUI)                    |
| `npm run docker:up`        | Start all Docker services                            |
| `npm run docker:down`      | Stop all Docker services                             |
| `npm run swagger:generate` | Export OpenAPI spec to file                           |

---

## License

**Proprietary — Amrutam Health.** All rights reserved.