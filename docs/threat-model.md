# Amrutam Telemedicine System — Threat Model

> **Version:** 1.0.0
> **Last Updated:** 2025
> **Methodology:** STRIDE (Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service, Elevation of Privilege)
> **Audience:** Security engineers, architects, compliance team

---

## 1. Attack Surface Analysis

### 1.1 External Attack Surface

| Surface | Description | Authentication | Threat Level |
|---------|-------------|----------------|--------------|
| REST API (`/api/v1/*`) | All client-facing endpoints for authentication, booking, consultation, prescription, search, and admin operations. | JWT + optional MFA. Unauthenticated: login, register, health checks. | High |
| OpenAPI Documentation (`/api/docs`) | Swagger UI exposing all API schemas, parameter types, and endpoint documentation. | None (disabled in production). | Medium (dev), None (prod) |
| Health Endpoints (`/health`, `/ready`, `/live`) | Infrastructure probes for liveness and dependency readiness. | None. | Low |

### 1.2 Internal Attack Surface

| Surface | Description | Access Control | Threat Level |
|---------|-------------|----------------|--------------|
| PostgreSQL (port 5432) | Primary data store for all application data including PII, prescriptions, and audit logs. | Network-level (VPC/private network), credentials via `DATABASE_URL` env var. | High |
| Redis (port 6379) | Cache store and BullMQ queue backend. Stores cached query results, session-like data, and job payloads. | Network-level, optional `REDIS_PASSWORD`. | Medium |
| BullMQ Queues (`audit`, `notification`) | Asynchronous job queues for audit logging and notifications. Job payloads may contain consultation IDs, user IDs, and classification data. | Redis authentication. | Medium |

### 1.3 Human Attack Surface

| Surface | Description | Risk |
|---------|-------------|------|
| Admin dashboard | Web interface for SUPER_ADMIN users to view system health, audit logs, and manage users/roles. | Privilege escalation if admin credentials are compromised. |
| API keys / Secrets | JWT secrets, database URLs, Redis passwords, and MFA secrets managed via environment variables. | Secret leakage through logs, error messages, or compromised deployment systems. |
| Developer workstations | Local `.env` files with production credentials during debugging. | Credential exposure through uncommitted `.env` files or screenshot sharing. |

---

## 2. STRIDE Threat Analysis

### 2.1 Spoofing — Identity Forgery

**Definition:** An attacker impersonates a legitimate user, service, or system.

| Threat | Likelihood | Impact | Mitigation | Status |
|--------|:----------:|:------:|------------|--------|
| Stolen JWT access token used to impersonate user | Medium | High | Short-lived tokens (15 min) limit exposure window. Token contains `sub` (user ID), `email`, and `role` — no sensitive data. | ✅ Mitigated |
| Stolen refresh token used to generate new access tokens | Medium | High | Token rotation on refresh invalidates previous refresh token. Separate signing secret for refresh tokens. | ✅ Mitigated |
| Credential stuffing / brute-force login | High | Medium | Account lockout after 5 failed attempts (15-min lock). Rate limiting (100 req/60s per IP). | ✅ Mitigated |
| MFA bypass | Low | High | TOTP requires time-based secret (6 digits, 30s step). Secret is not exposed in API responses. 10 backup codes provided for recovery. | ✅ Mitigated |
| Fake X-Forwarded-For header | Medium | Low | IP extraction trusts `X-Forwarded-For` (first entry). In production, the reverse proxy should overwrite this header. | ⬙ Configurable |
| JWT secret compromise | Low | Critical | Secrets loaded from environment variables, never hardcoded. Separate secrets for access and refresh tokens. Rotate secrets periodically. | ✅ Mitigated |

### 2.2 Tampering — Data Modification

**Definition:** An attacker modifies data or code without authorization.

| Threat | Likelihood | Impact | Mitigation | Status |
|--------|:----------:|:------:|------------|--------|
| Modify another user's booking | Medium | High | Ownership check in `BookingService.cancelBooking()`: only the booking owner (patient) can cancel. | ✅ Mitigated |
| Modify another user's profile | Medium | Medium | Profile update endpoints use `@CurrentUser('sub')` to scope updates to the authenticated user. | ✅ Mitigated |
| Inject malicious data into prescriptions | Low | Critical | Prescription creation restricted to doctors via `@RequireRoles(UserRole.DOCTOR)`. `class-validator` enforces structure on medication JSON. | ✅ Mitigated |
| Tamper with audit logs | Low | High | Audit logs are written asynchronously via BullMQ with no update/delete API exposed. Audit entries are immutable from the application layer. | ✅ Mitigated |
| SQL injection via user input | Low | Critical | Prisma generates parameterized queries for all operations. Raw queries use tagged template literals with bound parameters. Global `ValidationPipe` rejects unexpected input. | ✅ Mitigated |
| Concurrent slot double-booking | Medium | High | Optimistic locking via `updatedAt` field in `BookingSagaService.reserveSlot()`. `updateMany` with version check ensures atomicity. ConflictException on race condition. | ✅ Mitigated |
| Manipulate payment amount | Low | Critical | Payment amount is derived from `Doctor.consultationFee` server-side, not from client input. | ✅ Mitigated |

### 2.3 Repudiation — Denial of Actions

**Definition:** A user or system denies having performed an action, and there is insufficient evidence to prove otherwise.

| Threat | Likelihood | Impact | Mitigation | Status |
|--------|:----------:|:------:|------------|--------|
| Doctor denies creating a prescription | Medium | High | `AuditInterceptor` captures all mutations (POST/PUT/PATCH/DELETE) with user ID, IP address, user agent, and timestamp. Audit entries are enqueued to BullMQ for asynchronous persistence. | ✅ Mitigated |
| Admin denies changing user role | Low | Critical | `AuditAction.ROLE_CHANGED` is emitted on role changes. Full audit trail with actor identity. | ✅ Mitigated |
| User denies logging in from a specific IP | Medium | Medium | Login attempts (successful and failed) are captured in audit logs. Failed login increments `failedAttempts` counter and is auditable. | ✅ Mitigated |
| Attacker deletes audit logs to cover tracks | Low | Critical | No delete API exists for audit logs. Database-level protection via restricted database credentials for the application user (no DELETE on `audit_logs`). | ✅ Mitigated |

**Audit Log Integrity Features:**

- **User identification:** JWT `sub` (user ID) captured for authenticated actions.
- **Network origin:** Client IP from `X-Forwarded-For` or `req.ip`.
- **Client context:** `User-Agent` header logged for device/browser tracking.
- **Payload capture:** Request and response bodies captured (sensitive fields redacted, payloads truncated at 10KB).
- **Data classification:** Each audit entry tagged as `PUBLIC`, `INTERNAL`, `CONFIDENTIAL`, or `RESTRICTED`.
- **Action taxonomy:** Enumerated `AuditAction` values covering all system operations (CREATE, READ, UPDATE, DELETE, LOGIN, LOGOUT, LOGIN_FAILED, MFA_ENABLED, MFA_DISABLED, BOOKING_CREATED, BOOKING_CANCELLED, PRESCRIPTION_CREATED, PRESCRIPTION_UPDATED, ROLE_CHANGED, PASSWORD_CHANGED, PASSWORD_RESET_REQUESTED).

### 2.4 Information Disclosure — Data Exposure

**Definition:** Sensitive information is exposed to unauthorized parties.

| Threat | Likelihood | Impact | Mitigation | Status |
|--------|:----------:|:------:|------------|--------|
| Password hash exposure in API response | Low | Critical | All Prisma queries use explicit `select` to exclude `passwordHash`. No endpoint returns this field. | ✅ Mitigated |
| Patient views another patient's consultation | Medium | High | `BookingService.getBookingDetails()` checks `consultation.patientId === userId || consultation.doctorId === userId`. | ✅ Mitigated |
| Sensitive data in audit logs | Medium | High | `AuditInterceptor.sanitizePayload()` redacts: `password`, `passwordHash`, `mfaSecret`, `token`, `accessToken`, `refreshToken`. Response payloads truncated at 10KB. | ✅ Mitigated |
| Error messages revealing internals | Medium | Low | `disableErrorMessages: true` in production ValidationPipe. Global exception filter returns sanitized error responses. | ✅ Mitigated |
| MFA secret exposure | Low | Critical | `mfaSecret` is never included in any API response. Only returned during initial MFA setup to the authenticated user. | ✅ Mitigated |
| Prescriptions visible to unauthorized users | Medium | High | Prescription listing requires `@RequireRoles(UserRole.DOCTOR)` or patient-scoped queries. | ✅ Mitigated |
| Enumeration of users via login error messages | Medium | Low | Login returns generic "Invalid email or password" regardless of whether the email exists. | ✅ Mitigated |
| Database credentials in logs | Low | Critical | Prisma connection strings are loaded from env vars. Winston logger does not log configuration objects. Docker multi-stage build excludes `.env` files. | ✅ Mitigated |
| Unencrypted data at rest | Medium | High | Field-level encryption (AES-256-GCM) for RESTRICTED data (prescriptions, diagnoses, payment details) is not yet implemented. | ⬙ Recommended |

### 2.5 Denial of Service (DoS)

**Definition:** An attacker renders the system unavailable to legitimate users.

| Threat | Likelihood | Impact | Mitigation | Status |
|--------|:----------:|:------:|------------|--------|
| API flood — excessive requests | High | High | Global rate limiting: 100 requests per 60 seconds per IP via `ThrottlerGuard`. | ✅ Mitigated |
| Slow queries on large tables | Medium | Medium | B-tree indexes on all frequently queried columns. Audit log partitioning by month. PgBouncer for connection pooling. | ✅ Mitigated |
| Connection pool exhaustion | Medium | High | Prisma connection pooling. PgBouncer recommendation for production. BullMQ async processing offloads non-critical work. | ✅ Mitigated |
| Redis unavailability | Low | Medium | Cache-aside pattern with graceful degradation. All cache reads/writes are wrapped in `try/catch` — failures log warnings and fall through to database. | ✅ Mitigated |
| BullMQ queue backlog | Medium | Medium | `removeOnComplete` and `removeOnFail` limits prevent unbounded memory growth. Audit processor (concurrency: 5) and notification processor (concurrency: 3) limit parallel processing. | ✅ Mitigated |
| Large request payloads | Medium | Medium | `ValidationPipe` with `whitelist` and `forbidNonWhitelisted` strips unknown properties. NestJS has built-in request body size limits (configurable via Express). | ✅ Mitigated |
| Database-level DoS via expensive queries | Medium | Medium | Pagination limits (`@Max(100)`) prevent unbounded result sets. Sort field whitelists prevent arbitrary ORDER BY injection. | ✅ Mitigated |
| Container resource exhaustion | Low | Medium | Docker HEALTHCHECK enables orchestrator-level restart policies. Resource limits should be set via Docker Compose or Kubernetes (memory/CPU). | ⬙ Configurable |

### 2.6 Elevation of Privilege

**Definition:** An attacker gains access beyond their authorized level.

| Threat | Likelihood | Impact | Mitigation | Status |
|--------|:----------:|:------:|------------|--------|
| Patient accesses admin endpoints | Medium | High | `@RequireRoles(UserRole.SUPER_ADMIN)` on all admin routes. `RolesGuard` verifies `user.role` against required roles. | ✅ Mitigated |
| Patient creates prescriptions | Low | Critical | Prescription controller restricted to `@RequireRoles(UserRole.DOCTOR)`. | ✅ Mitigated |
| Doctor accesses another doctor's consultations | Medium | High | `BookingService.listDoctorBookings()` scopes by `doctorId` from JWT, not from request body. | ✅ Mitigated |
| User escalates role via API | Low | Critical | Role change endpoint restricted to `SUPER_ADMIN`. Uses `@RequireRoles(UserRole.SUPER_ADMIN)` guard. | ✅ Mitigated |
| JWT role manipulation | Low | Critical | JWT payload signed with server-side secret. Role field is set server-side during token generation and cannot be modified by the client. | ✅ Mitigated |
| Compromised SUPER_ADMIN account | Low | Critical | MFA recommended for all roles, especially SUPER_ADMIN. Account lockout after 5 failed attempts. Audit logging of all admin actions. | ✅ Mitigated |

**Role Hierarchy:**

```
SUPER_ADMIN  —  Full system access: user management, role changes, audit logs, system health
    │
  ADMIN      —  Administrative read access: dashboard stats, consultation reports, revenue data
    │
  DOCTOR     —  Clinical operations: view/manage own consultations, create prescriptions, update profile
    │
  PATIENT    —  Self-service: manage own profile, book/cancel appointments, view own consultations and prescriptions
```

---

## 3. Data Classification

All data handled by the system is classified into four tiers, which drive encryption requirements, retention policies, and access controls.

| Classification | Description | Examples | Access | Encryption Requirements |
|---|---|---|---|---|
| **PUBLIC** | Information intended for public consumption. Non-sensitive. | Doctor name, specialization, rating, experience years, verification status, total reviews | Unauthenticated (read) | TLS in transit |
| **INTERNAL** | Operational data not intended for public access but not personally identifiable. | Consultation metadata (status, scheduled time), system metrics, queue health, audit log entries (non-PII) | Authenticated users (role-scoped) | TLS in transit |
| **CONFIDENTIAL** | Personally identifiable information (PII) and protected health information (PHI). | Patient profiles, consultation notes, diagnoses, follow-up recommendations, user email, phone numbers, MFA enablement status | Owner + authorized roles (doctor, admin) | TLS in transit + AES-256-GCM at rest (recommended) |
| **RESTRICTED** | Highly sensitive data requiring the strictest protections. | Prescriptions (medications, dosages), MFA secrets, payment details (amounts, method, gateway references), password hashes | Minimum necessary access only | TLS in transit + AES-256-GCM at rest (required) |

**Classification in Practice:**

- Audit log entries are tagged with `DataClassification` to enable differentiated retention and access policies.
- `AuditInterceptor` allows per-endpoint classification via `@SetMetadata(AUDIT_CLASSIFICATION, DataClassification.CONFIDENTIAL)`.
- The `AuditAction` enum provides granular action-level classification for querying and reporting.

---

## 4. Risk Assessment Matrix

| # | Threat | Likelihood | Impact | Risk | Mitigation | Status |
|---|--------|:----------:|:------:|:----:|------------|--------|
| 1 | Credential stuffing / brute-force login | H | M | **H** | Account lockout (5 attempts / 15 min), rate limiting (100 req/60s) | ✅ Mitigated |
| 2 | Stolen JWT access token | M | H | **H** | Short-lived tokens (15 min), separate refresh secret | ✅ Mitigated |
| 3 | Stolen refresh token | M | H | **H** | Token rotation on refresh, 7-day expiry | ✅ Mitigated |
| 4 | Patient accesses another patient's data | M | H | **H** | Resource-level ownership checks in service layer | ✅ Mitigated |
| 5 | SQL injection | L | C | **H** | Prisma parameterized queries, input validation, whitelist | ✅ Mitigated |
| 6 | Concurrent double-booking | M | H | **H** | Optimistic locking on slot reservation (updatedAt) | ✅ Mitigated |
| 7 | API flood / DDoS | H | H | **H** | Global rate limiting, connection pooling, async job processing | ✅ Mitigated |
| 8 | Prescription tampering | L | C | **H** | Doctor-only access, input validation, audit logging | ✅ Mitigated |
| 9 | Role escalation via JWT manipulation | L | C | **H** | Server-side JWT signing, role set from database | ✅ Mitigated |
| 10 | Unencrypted data at rest (RESTRICTED) | M | C | **H** | AES-256-GCM field encryption (recommended, not yet implemented) | ⬙ Recommended |
| 11 | Fake X-Forwarded-For header | M | L | **M** | Reverse proxy should overwrite X-Forwarded-For | ⬙ Configurable |
| 12 | Audit log tampering / deletion | L | H | **M** | No delete API for audit logs, async persistence via BullMQ | ✅ Mitigated |
| 13 | MFA secret exposure | L | C | **M** | Never included in API responses, stored as VarChar(64) | ✅ Mitigated |
| 14 | Error message information leakage | M | M | **M** | Production error suppression, sanitized exception filter | ✅ Mitigated |
| 15 | Container resource exhaustion | L | M | **M** | Docker HEALTHCHECK, graceful shutdown, resource limits (recommended) | ⬙ Configurable |
| 16 | Redis unavailability | L | M | **M** | Cache-aside with graceful degradation, try/catch on all cache ops | ✅ Mitigated |
| 17 | Refresh token revocation gap | M | M | **M** | Redis blocklist for explicit revocation (recommended, not yet implemented) | ⬙ Recommended |
| 18 | Vulnerable dependencies | M | M | **M** | npm audit, Dependabot, lock file (`npm ci`) | ⬙ Recommended |
| 19 | User enumeration via registration | M | L | **L** | Registration returns generic `409 Conflict` without revealing if email exists (same message) | ✅ Mitigated |
| 20 | Slow queries on audit_logs | L | M | **L** | Monthly partitioning, B-tree indexes, `removeOnFail: 5000` limit | ✅ Mitigated |

**Legend:** L = Low, M = Medium, H = High, C = Critical

**Risk Scoring:** Risk = Likelihood × Impact (simplified: H×H=H, H×M=M, M×H=H, etc.)

---

## 5. Key Security Controls Summary

### Encryption

| Control | Scope | Status |
|---------|-------|--------|
| TLS 1.3 (via reverse proxy) | All data in transit | ✅ |
| HSTS with preload | Browser TLS enforcement | ✅ |
| bcrypt (12 rounds) | Password storage | ✅ |
| JWT HMAC-SHA256 | Token integrity | ✅ |
| AES-256-GCM (field-level) | RESTRICTED data at rest | ⬙ Recommended |

### Authentication & Authorization

| Control | Scope | Status |
|---------|-------|--------|
| JWT access + refresh tokens | All authenticated endpoints | ✅ |
| Token rotation on refresh | Session continuity | ✅ |
| TOTP MFA (6-digit, 30s) | All users (optional) | ✅ |
| Account lockout (5 attempts / 15 min) | Login endpoint | ✅ |
| RBAC (4 roles) | All endpoints | ✅ |
| Resource-level ownership | Booking, profile, prescription | ✅ |
| Idempotency keys | Write operations | ✅ |

### Monitoring & Audit

| Control | Scope | Status |
|---------|-------|--------|
| AuditInterceptor (auto-capture mutations) | All POST/PUT/PATCH/DELETE | ✅ |
| Sensitive field redaction | Audit log payloads | ✅ |
| Response payload truncation (10KB) | Audit log responses | ✅ |
| Data classification tags | All audit entries | ✅ |
| Winston structured JSON logging | All application logs | ✅ |
| OpenTelemetry tracing | All operations (when configured) | ✅ |
| Health / readiness / liveness endpoints | Infrastructure monitoring | ✅ |

### Input & API Security

| Control | Scope | Status |
|---------|-------|--------|
| Global ValidationPipe (whitelist + forbid) | All endpoints | ✅ |
| class-validator decorators | All DTOs | ✅ |
| Rate limiting (100 req / 60s) | All endpoints | ✅ |
| Security headers (6 headers) | All responses | ✅ |
| CORS (configurable origins) | All endpoints | ✅ |
| Sort field whitelist | All list endpoints | ✅ |
| Pagination bounds (max 100) | All paginated endpoints | ✅ |

### Infrastructure

| Control | Scope | Status |
|---------|-------|--------|
| Non-root container user | Docker | ✅ |
| Multi-stage Docker build | Docker | ✅ |
| Secrets via environment variables | All environments | ✅ |
| No secrets in images | Docker | ✅ |
| Graceful shutdown | NestJS + OTEL | ✅ |
| Docker HEALTHCHECK | Container orchestration | ✅ |
| Swagger disabled in production | API documentation | ✅ |

---

## 6. Recommendations

### High Priority (Before Production Launch)

1. **Implement refresh token revocation** — Add a Redis blocklist keyed by `userId:tokenHash` with TTL matching token expiry. Invalidate on password change, MFA enable/disable, and explicit logout.
2. **Add AES-256-GCM field-level encryption** — Encrypt `Prescription.medications`, `Consultation.diagnosis`, `Consultation.notes`, and `Payment.gatewayRef` at the application layer via Prisma middleware.
3. **Integrate `npm audit` into CI** — Add `npm audit --audit-level=high --production` as a CI gate that fails the build on high/critical vulnerabilities.
4. **Configure Dependabot or Renovate** — Automated dependency update pull requests with auto-merge for patch versions.

### Medium Priority (Post-Launch Hardening)

5. **Implement container resource limits** — Add `deploy.resources.limits` (memory, CPU) to Docker Compose and Kubernetes manifests.
6. **Add SAST to CI pipeline** — Integrate a static analysis tool (e.g., SonarQube, Snyk Code) for automated code quality and security scanning.
7. **Implement branch protection rules** — Require signed commits, minimum 1 approved review, and passing CI checks before merge.
8. **Configure X-Forwarded-For overwrite** — Ensure the reverse proxy sets `X-Forwarded-For` from the real client IP, preventing header spoofing.

### Low Priority (Continuous Improvement)

9. **Add IP-based allowlisting** for admin endpoints in production.
10. **Implement automated audit log archival** — Detach old monthly partitions and move to cold storage (S3) after 90 days.
11. **Add real-time alerting** — Integrate audit log monitoring (e.g., failed login spikes, privilege escalation attempts) with a SIEM or alerting system (PagerDuty, Opsgenie).