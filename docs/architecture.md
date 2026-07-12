# Amrutam Telemedicine System — Architecture Document

> **Version:** 1.0.0
> **Last Updated:** 2025
> **Audience:** Engineering team, DevOps, technical stakeholders

---

## 1. High-Level Architecture

The Amrutam Telemedicine System is a **NestJS monolith** built on a modular architecture that enforces separation of concerns at the domain level. While the application runs as a single process, each domain feature is encapsulated in its own NestJS module with clearly defined boundaries, making future extraction into microservices straightforward if scale demands it.

The system is built on the **Node.js 20** runtime and uses **TypeScript** throughout. The data access layer is handled exclusively by **Prisma ORM**, which generates a type-safe query builder against a **PostgreSQL** database. **Redis** serves dual purposes: as a cache store (via `cache-manager-ioredis`) and as the backing store for **BullMQ** job queues. All external configuration is supplied through environment variables and loaded via `@nestjs/config`.

```mermaid
graph TB
    subgraph Clients
        WebApp[Web Application]
        MobileApp[Mobile Application]
        AdminDash[Admin Dashboard]
    end

    subgraph Edge["Edge / Reverse Proxy"]
        LB[Load Balancer / Reverse Proxy<br/>TLS 1.3 Termination]
    end

    subgraph API["NestJS Application (Monolith)"]
        direction TB
        GW[API Gateway Layer<br/>CORS | Security Headers<br/>Rate Limiting | Validation]

        subgraph Modules["Domain Modules"]
            Auth[Auth Module]
            User[User Module]
            Doctor[Doctor Module]
            Booking[Booking Module]
            Consultation[Consultation Module]
            Prescription[Prescription Module]
            Search[Search Module]
            Admin[Admin Module]
            Audit[Audit Module]
            Jobs[Jobs Module]
        end

        subgraph Infra["Infrastructure Modules"]
            PrismaMod[Prisma Module]
            Health[Health Module]
            Common[Common Module]
        end
    end

    subgraph Data["Data Layer"]
        PG[(PostgreSQL<br/>Primary Data Store)]
        Redis[(Redis<br/>Cache + BullMQ Backend)]
    end

    subgraph Queues["Async Job Queues"]
        AQ[Audit Queue]
        NQ[Notification Queue]
    end

    WebApp --> LB
    MobileApp --> LB
    AdminDash --> LB
    LB --> GW
    GW --> Modules
    Modules --> Infra
    PrismaMod --> PG
    Modules --> Redis
    Jobs --> Queues
    AQ --> Redis
    NQ --> Redis
```

### Layered Architecture

Every request that passes through the API Gateway follows a strict layered pattern:

| Layer | Responsibility | Example |
|---|---|---|
| **Controllers** | HTTP request/response mapping, DTO validation, decorator-based guard composition | `BookingController.createBooking()` |
| **Services** | Business logic, orchestration, transaction coordination | `BookingService.createBooking()` |
| **Saga Services** | Multi-step distributed transaction orchestration with compensations | `BookingSagaService.executeBooking()` |
| **Prisma (Repository)** | Type-safe database queries, connection management | `PrismaService.consultation.create()` |

This separation ensures that controllers remain thin, services contain testable business logic, and data access is centralized through Prisma's generated client.

---

## 2. Data Flow

### Synchronous Request Flow

Every authenticated API request traverses the following pipeline:

```mermaid
sequenceDiagram
    participant C as Client
    participant TG as ThrottlerGuard<br/>(Rate Limit)
    participant JG as JwtAuthGuard<br/>(Authentication)
    participant RG as RolesGuard<br/>(Authorization)
    participant CTL as Controller
    participant SVC as Service
    participant PRS as PrismaService
    participant PG as PostgreSQL
    participant R as Redis<br/>(Cache)

    C->>TG: HTTP Request
    TG->>JG: Rate limit passed
    JG->>RG: JWT validated
    RG->>CTL: Role authorized
    CTL->>CTL: ValidationPipe<br/>(whitelist + transform)
    CTL->>SVC: Validated DTO

    SVC->>R: cache.get(key)
    alt Cache HIT
        R-->>SVC: Cached data
    else Cache MISS
        R-->>SVC: null
        SVC->>PRS: Query
        PRS->>PG: SQL (parameterized)
        PG-->>PRS: Result set
        PRS-->>SVC: Typed entities
        SVC->>R: cache.set(key, data, TTL)
    end

    SVC-->>CTL: Domain object
    CTL-->>C: ApiSuccessResponse

    Note over TG,R: AuditInterceptor captures<br/>mutations asynchronously
```

### Caching Strategy

The system uses a **cache-aside pattern** with graceful degradation. All cache operations are wrapped in `try/catch` blocks — if Redis is unavailable, the application falls through to the database without failing. This ensures high availability even during Redis outages.

| Cache Target | Key Pattern | TTL | Rationale |
|---|---|---|---|
| Doctor list/search results | `doctors:list\|p:1\|l:10\|...` | 5 minutes | High read-to-write ratio; brief staleness acceptable |
| Doctor availability slots | `doctor:{id}:availability:{from}:{to}` | 2 minutes | Slot availability changes rapidly; short TTL minimizes double-booking risk |
| Admin dashboard stats | `admin:dashboard:stats` | 1 minute | Aggregation queries are expensive; real-time accuracy not critical |
| Doctor/patient search results | `search\|doctors\|q:...` | 3 minutes | Search results tolerate brief staleness |

### Async Job Flow

Non-critical side effects (audit logging, notifications) are offloaded to BullMQ queues backed by Redis. This keeps the synchronous request path fast and ensures eventual consistency for cross-cutting concerns.

```mermaid
graph LR
    SVC[Service Layer] -->|enqueue| AQ[Audit Queue]
    SVC -->|enqueue| NQ[Notification Queue]
    AQ --> AP[AuditProcessor<br/>concurrency: 5]
    NQ --> NP[NotificationProcessor<br/>concurrency: 3]
    AP --> PG[(PostgreSQL)]
    NP -->|TODO: Email/SMS| EXT[External Provider]
```

---

## 3. Booking Flow — Saga Pattern

The booking flow is the most complex transaction in the system, involving four critical steps that must be executed atomically. The `BookingSagaService` implements the **Saga pattern** with compensating transactions to ensure data consistency without relying on distributed locks or long-running database transactions.

```mermaid
sequenceDiagram
    actor P as Patient
    participant API as BookingController
    participant BS as BookingService
    participant SAGA as BookingSagaService
    participant DB as PostgreSQL
    participant NQ as Notification Queue
    participant AQ as Audit Queue

    P->>API: POST /bookings<br/>X-Idempotency-Key: <key>
    API->>BS: createBooking(patientId, dto)
    BS->>DB: Check idempotencyKey
    alt Idempotency key exists
        DB-->>BS: Existing consultation
        BS-->>API: Return existing (200 OK)
        API-->>P: Existing booking
    end

    BS->>SAGA: executeBooking(params)

    Note over SAGA: STEP 1 — Reserve Slot (Critical)
    SAGA->>DB: SELECT slot (optimistic lock)
    DB-->>SAGA: slot + updatedAt
    SAGA->>DB: UPDATE slot SET isBooked=true<br/>WHERE updatedAt = <before>
    DB-->>SAGA: count = 1 (success)
    Note over SAGA: Register compensation:<br/>set isBooked=false

    Note over SAGA: STEP 2 — Create Consultation (Critical)
    SAGA->>DB: INSERT consultation<br/>(idempotencyKey)
    DB-->>SAGA: consultation
    Note over SAGA: Register compensation:<br/>DELETE consultation

    Note over SAGA: STEP 3 — Initiate Payment (Critical)
    SAGA->>DB: INSERT payment (PENDING)
    DB-->>SAGA: payment
    Note over SAGA: Register compensation:<br/>UPDATE payment status=FAILED

    Note over SAGA: STEP 4 — Send Notification (Non-critical)
    SAGA->>NQ: booking-confirmation job

    Note over SAGA: STEP 5 — Audit Log (Non-critical)
    SAGA->>AQ: BOOKING_CREATED job

    SAGA-->>BS: consultation
    BS-->>API: consultation (201)
    API-->>P: Booking created

    rect rgb(255, 230, 230)
        Note over SAGA,DB: COMPENSATION FLOW (on failure)
        SAGA->>DB: Compensate Payment: status=FAILED
        SAGA->>DB: Compensate Consultation: DELETE
        SAGA->>DB: Compensate Slot: isBooked=false
    end
```

### Compensation Strategy

- **Critical steps (1-3)**: Each step registers a compensation function before execution. If any subsequent step fails, all compensations run in **LIFO order** (reverse of execution). Each compensation is independent — a failure in one does not prevent others from executing.
- **Non-critical steps (4-5)**: Notification and audit jobs are fire-and-forget. Failures are logged but do not trigger compensation.
- **Optimistic locking**: Slot reservation uses the `updatedAt` field as a version check. If two concurrent requests try to book the same slot, only one succeeds (`count = 1`); the other receives `count = 0` and a `ConflictException`.

---

## 4. Entity Relationship Diagram

The data model consists of seven core entities with well-defined relationships and indexing strategy.

```mermaid
erDiagram
    User {
        string id PK "ULID"
        string email UK "Unique login"
        string passwordHash "bcrypt 12 rounds"
        enum role "PATIENT|DOCTOR|ADMIN|SUPER_ADMIN"
        boolean isActive "Soft disable"
        boolean isMfaEnabled "TOTP MFA"
        string mfaSecret "Nullable, VarChar(64)"
        int failedAttempts "Lockout counter"
        datetime lockedUntil "Nullable, 15-min lock"
        datetime lastLoginAt "Nullable"
        datetime createdAt
        datetime updatedAt
    }

    Profile {
        string id PK "ULID"
        string userId FK "Unique, Cascade delete"
        string firstName "VarChar(100)"
        string lastName "VarChar(100)"
        string phone "Nullable, VarChar(20)"
        datetime dateOfBirth "Nullable"
        string gender "Nullable, VarChar(20)"
        json address "Nullable"
        string avatarUrl "Nullable"
        datetime createdAt
        datetime updatedAt
    }

    Doctor {
        string id PK "ULID"
        string userId FK "Unique, Cascade delete"
        string specialization "VarChar(200)"
        string licenseNumber "VarChar(100)"
        int experienceYears
        text bio "Nullable"
        int consultationFee "Paise (smallest unit)"
        float rating "Default 0.0"
        int totalReviews "Default 0"
        boolean isVerified
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }

    AvailabilitySlot {
        string id PK "ULID"
        string doctorId FK "Cascade delete"
        date date
        datetime startTime
        datetime endTime
        boolean isBooked "Default false"
        boolean isBlocked "Default false"
        datetime createdAt
        datetime updatedAt
    }

    Consultation {
        string id PK "ULID"
        string patientId FK
        string doctorId FK
        string slotId FK "Nullable, Unique"
        enum status "SCHEDULED|IN_PROGRESS|COMPLETED|CANCELLED|NO_SHOW"
        datetime scheduledAt
        datetime startedAt "Nullable"
        datetime endedAt "Nullable"
        text notes "Nullable"
        text diagnosis "Nullable"
        boolean followUpRecommended
        text cancellationReason "Nullable"
        string idempotencyKey "Nullable, Unique"
        datetime createdAt
        datetime updatedAt
    }

    Prescription {
        string id PK "ULID"
        string consultationId FK "Unique, Cascade delete"
        string doctorId FK
        string patientId
        json medications "Array of med objects"
        text notes "Nullable"
        datetime createdAt
        datetime updatedAt
    }

    Payment {
        string id PK "ULID"
        string consultationId FK "Unique, Cascade delete"
        string patientId
        int amount "Paise"
        enum method "UPI|CARD|NET_BANKING|WALLET"
        enum status "PENDING|COMPLETED|FAILED|REFUNDED"
        string gatewayRef "Nullable, VarChar(255)"
        string idempotencyKey "Nullable, Unique"
        datetime createdAt
        datetime updatedAt
    }

    AuditLog {
        string id PK "ULID"
        string userId FK "Nullable, SetNull on delete"
        enum action "CREATE|READ|UPDATE|DELETE|LOGIN|..."
        string resourceType "VarChar(100)"
        string resourceId "VarChar(255)"
        string ipAddress "Nullable, VarChar(45)"
        text userAgent "Nullable"
        json requestPayload "Nullable, sensitive fields redacted"
        json responsePayload "Nullable, truncated >10KB"
        enum classification "PUBLIC|INTERNAL|CONFIDENTIAL|RESTRICTED"
        datetime createdAt
    }

    User ||--o| Profile : "has one"
    User ||--o| Doctor : "has one"
    User ||--o{ Consultation : "patient in (ConsultationPatient)"
    Doctor ||--o{ Consultation : "doctor for (ConsultationDoctor)"
    Doctor ||--o{ AvailabilitySlot : "has many"
    AvailabilitySlot ||--o| Consultation : "booked for"
    Consultation ||--o| Prescription : "has one"
    Consultation ||--o| Payment : "has one"
    Prescription }o--|| User : "written by (PrescriptionDoctor)"
    User ||--o{ AuditLog : "performed by"
```

---

## 5. Retry & Backoff Strategy

### BullMQ Queue Configuration

The system defines two BullMQ queues with distinct reliability profiles:

| Queue | Max Retries | Backoff Type | Base Delay | Concurrency | Failure Retention |
|---|---|---|---|---|---|
| **audit** | 3 | Exponential | 2,000 ms | 5 workers | Last 5,000 failed jobs |
| **notification** | 3 | Exponential | 2,000 ms | 3 workers | Last 5,000 failed jobs |

**Exponential backoff formula:** `delay = base * 2^(attempt - 1)` → 2s, 4s, 8s for three attempts.

**Completion retention:** Last 1,000 completed jobs are retained for debugging and replay.

### Per-Job Override

Individual job enqueues can override queue defaults. For example, the booking saga enqueues notification and audit jobs with explicit `attempts: 3` and `backoff: { type: 'exponential', delay: 2000 }` to ensure consistency even if queue defaults change.

### HTTP Client Retry (External Services)

For external service calls (payment gateways, notification providers — currently stubbed), the recommended pattern is **exponential backoff with jitter**:

```
delay = min(base * 2^attempt + random(0, 1000), maxDelay)
```

This prevents thundering herd effects when multiple instances retry simultaneously.

### Database Retry

Prisma provides built-in query retry for transient connection errors. The system uses Prisma's default retry behavior, which retries failed queries up to 3 times for connection-related errors. For production deployments handling 100k+ daily consultations, **PgBouncer** is recommended as a connection pooler to:

- Limit the number of PostgreSQL backend connections
- Reduce connection setup/teardown overhead
- Provide graceful degradation under connection storms

---

## 6. Data Partitioning & Indexing

### Table Partitioning for Audit Logs

The `audit_logs` table is designed for **range partitioning by month**. In a high-volume telemedicine system, audit logs grow rapidly and historical data is queried infrequently.

```sql
-- Recommended partition creation (run monthly via cron)
CREATE TABLE audit_logs_2025_01 PARTITION OF audit_logs
    FOR VALUES FROM ('2025-01-01') TO ('2025-02-01');

CREATE TABLE audit_logs_2025_02 PARTITION OF audit_logs
    FOR VALUES FROM ('2025-02-01') TO ('2025-03-01');
```

**Benefits:**
- Query performance: queries filtered by `createdAt` only scan the relevant partition.
- Maintenance efficiency: old partitions can be detached and archived without locking the active table.
- Storage optimization: cold partitions can be compressed or moved to cheaper storage tiers.

### Indexing Strategy

B-tree indexes are defined on all frequently queried columns as declared in the Prisma schema:

| Table | Indexed Columns | Query Pattern |
|---|---|---|
| `users` | `email` (unique), `role`, `isActive` | Login lookup, role-based listing, active user filtering |
| `profiles` | `(firstName, lastName)` composite, `phone` | Name search, phone lookup |
| `doctors` | `specialization`, `(isActive, isVerified)` composite, `rating` | Specialization filter, verified doctor listing, sort by rating |
| `availability_slots` | `(doctorId, date)` composite (unique), `isBooked`, `date` | Slot lookup by doctor and date, available slot queries |
| `consultations` | `(patientId, status)` composite, `(doctorId, scheduledAt)` composite, `(status, scheduledAt)` composite, `idempotencyKey` (unique) | Patient booking listing, doctor schedule view, status-based dashboards, idempotent writes |
| `prescriptions` | `patientId`, `doctorId` | Patient prescription history, doctor prescription listing |
| `payments` | `patientId`, `status`, `idempotencyKey` (unique) | Patient payment history, payment status filtering, idempotent writes |
| `audit_logs` | `(userId, createdAt)` composite, `(resourceType, resourceId)` composite, `(action, createdAt)` composite | User activity audit, resource change tracking, action-based filtering |

### Connection Pooling Recommendation

For a target of **100,000 daily consultations**, the recommended PostgreSQL and PgBouncer configuration is:

| Setting | Value | Rationale |
|---|---|---|
| PgBouncer `max_client_conn` | 1000 | Handles peak HTTP connection count |
| PgBouncer `default_pool_size` | 50 | Limits actual PostgreSQL connections |
| PgBouncer `pool_mode` | `transaction` | Releases connections after each transaction |
| PostgreSQL `max_connections` | 100 | Provides headroom above pool size |
| Prisma `connection_limit` | 20 (per instance) | Aligns with pool allocation per app instance |

---

## 7. Transaction Management

### Prisma Interactive Transactions

Multi-step operations that must succeed or fail atomically use Prisma's interactive transactions (`$transaction`). For example:

- **User registration**: Creates both a `User` and a `Profile` in a single transaction.
- **Booking cancellation**: Updates consultation status, releases the availability slot, and marks the payment as refunded — all within one transaction with `maxWait: 5000ms` and `timeout: 10000ms`.

Interactive transactions run on a single database connection from the pool, so they should be kept short to avoid pool starvation.

### Saga Pattern for Booking Flow

The booking flow uses a **choreography-based saga** implemented in `BookingSagaService`. Unlike a single database transaction, the saga executes each step independently and maintains a stack of compensation functions. This approach:

- Avoids long-running transactions that could hold row locks.
- Supports cross-service boundaries (when notification and audit are externalized).
- Provides clear separation between forward steps and rollback logic.

### Optimistic Locking for Slot Reservation

Concurrent slot booking is handled through optimistic locking using the `updatedAt` timestamp:

```
UPDATE availability_slots
SET isBooked = true
WHERE id = ? AND isBooked = false AND updatedAt = ?
```

If `count = 0`, the slot was modified by another transaction, and the request fails with a `409 Conflict`. This is preferable to pessimistic locking (`SELECT ... FOR UPDATE`) because:

- No row-level locks are held during the request.
- Better throughput under moderate contention.
- The patient simply retries with a different slot.

---

## 8. Observability

### Structured Logging (Winston)

All application logs are structured as JSON via Winston, including:

- `timestamp` — ISO 8601 with millisecond precision
- `level` — Configurable via `LOG_LEVEL` env var (default: `info`)
- `service` — Always `amrutam-telemedicine`
- `environment` — `development`, `production`, etc.
- `context` — NestJS module/class context
- `message` — Log message with stack traces for errors

Optional **Loki transport** is available when `LOKI_URL` is configured, enabling centralized log aggregation in Grafana stacks.

### OpenTelemetry Tracing

When `OTEL_EXPORTER_OTLP_ENDPOINT` is set, the application initializes the OpenTelemetry Node SDK with:

- **Auto-instrumentations** for HTTP, database queries, and internal NestJS layers.
- **OTLP/gRPC exporter** for trace data.
- **Graceful shutdown** on `SIGTERM`/`SIGINT` to flush pending spans.

This enables distributed tracing across the application and its dependencies (PostgreSQL, Redis, BullMQ) when visualized in tools like Jaeger or Grafana Tempo.

### Health Checks

Three tiers of health endpoints ensure operational readiness:

| Endpoint | Auth | Purpose | Checks |
|---|---|---|---|
| `GET /api/v1/health` | None | Liveness — process is alive | None (returns `ok`) |
| `GET /api/v1/live` | None | Liveness — lightweight | None (returns `alive`) |
| `GET /api/v1/ready` | None | Readiness — all deps reachable | PostgreSQL (`SELECT 1`), Redis (`PING`), BullMQ (queue counts) |

The Docker `HEALTHCHECK` instruction pings `/api/v1/health` every 30 seconds with a 10-second timeout.

### Audit Interceptor

A global `AuditInterceptor` automatically captures all mutation operations (POST, PUT, PATCH, DELETE) and designated sensitive reads. It extracts:

- User ID from JWT
- Client IP (from `X-Forwarded-For` or `req.ip`)
- User-Agent header
- Request payload (with sensitive fields redacted: `password`, `passwordHash`, `mfaSecret`, `token`)
- Response payload (truncated if > 10KB)

Audit entries are enqueued to the BullMQ `audit` queue for asynchronous persistence, ensuring they never block the request path.

---

## 9. Backup & Disaster Recovery Strategy

### Recovery Objectives

| Metric | Target | Rationale |
|---|---|---|
| **RPO** (Recovery Point Objective) | 1 hour | Maximum acceptable data loss. Achieved through hourly WAL archiving. |
| **RTO** (Recovery Time Objective) | 4 hours | Maximum acceptable downtime. Includes failover, verification, and application restart. |

### PostgreSQL Backup Strategy

| Method | Frequency | Retention | Purpose |
|---|---|---|---|
| `pg_dump` (logical backup) | Daily at 02:00 UTC | 30 days | Point-in-time recovery for data corruption or accidental deletion |
| WAL archiving (continuous) | Continuous | 7 days | Enables recovery to any point within the retention window |
| Base backup (`pg_basebackup`) | Weekly | 4 weeks | Fast restore baseline for full recovery scenarios |

### Redis Persistence

- **AOF (Append-Only File)** persistence is recommended for durability.
- `appendfsync everysec` provides a good balance between performance and durability (maximum 1 second of data loss).
- For the BullMQ queue backend, Redis persistence ensures that in-flight jobs survive a Redis restart. Failed jobs are retained in Redis for up to 5,000 entries for manual replay.

### Multi-Region Deployment (Recommendation)

For production systems requiring high availability:

1. **Primary region**: Runs the active application with read-write PostgreSQL.
2. **Replica region**: Read replica of PostgreSQL, standby Redis (via Redis Sentinel or Cluster), and a warm standby of the NestJS application.
3. **DNS-based failover**: Route 53 or equivalent health-check DNS with automatic failover to the replica region.
4. **Object storage**: Backups uploaded to cross-region object storage (e.g., S3 with cross-region replication) for geographic redundancy.

### Container Health & Graceful Shutdown

The Dockerfile includes a `HEALTHCHECK` instruction, and the NestJS application enables shutdown hooks (`app.enableShutdownHooks()`). On `SIGTERM`, the application:

1. Stops accepting new connections.
2. Waits for in-flight requests to complete (via NestJS lifecycle hooks).
3. Flushes OpenTelemetry spans.
4. Closes BullMQ worker connections gracefully.