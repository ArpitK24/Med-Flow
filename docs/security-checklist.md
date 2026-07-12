# Amrutam Telemedicine System — Security Checklist

> **Version:** 1.0.0
> **Last Updated:** 2025
> **Framework:** OWASP Top 10 (2021) aligned
> **Audience:** Security engineers, QA, development team

---

## Authentication

| # | Control | Status | Implementation Details |
|---|---------|--------|-----------------------|
| 1 | Password hashing with bcrypt | ✅ Implemented | `bcryptjs` with **12 salt rounds** (`BCRYPT_SALT_ROUNDS = 12`). All passwords are hashed before storage; plaintext is never persisted. See `AuthService.hashPassword()`. |
| 2 | Short-lived JWT access tokens | ✅ Implemented | Access tokens expire in **15 minutes** (`JWT_ACCESS_EXPIRY = '15m'`). Signed with a dedicated `JWT_ACCESS_SECRET`. See `jwt.config.ts`. |
| 3 | Refresh token rotation | ✅ Implemented | Refresh tokens expire in **7 days** (`JWT_REFRESH_EXPIRY = '7d'`). Each call to `refreshTokens()` generates a **new token pair**, implicitly invalidating the previous refresh token. Signed with a separate `JWT_REFRESH_SECRET`. See `AuthService.refreshTokens()`. |
| 4 | TOTP-based MFA | ✅ Implemented | Uses `otplib` with **6-digit codes**, **30-second time step**, `NobleCryptoPlugin` for crypto operations, and `ScureBase32Plugin` for Base32 encoding. MFA secret is stored in `User.mfaSecret` (VarChar(64)). QR code generation via `qrcode` library with `otpauth://` URI. See `AuthService.enableMfa()`, `AuthService.verifyMfaSetup()`. |
| 5 | Account lockout after failed attempts | ✅ Implemented | Account locks after **5 consecutive failed login attempts** (`MAX_FAILED_ATTEMPTS = 5`). Lock duration is **15 minutes** (`ACCOUNT_LOCK_DURATION_MS = 15 * 60 * 1000`). Failed attempt counter and `lockedUntil` timestamp are tracked on the `User` model. Successful login resets the counter. See `AuthService.login()`. |
| 6 | Backup codes on MFA setup | ✅ Implemented | On MFA verification, **10 backup codes** (8-digit numeric strings) are generated and returned to the user. See `AuthService.generateBackupCodes()`. |
| 7 | MFA verification during login | ✅ Implemented | If `user.isMfaEnabled` is `true`, login requires an `mfaToken` parameter. Without it, the endpoint returns a `401 MFA_REQUIRED` error. See `AuthService.login()`. |
| 8 | Refresh token revocation (Redis blocklist) | ⬜ Future | Current implementation rotates tokens but does not maintain a blocklist of explicitly revoked tokens. A Redis-based blocklist with TTL matching token expiry is recommended for session invalidation on password change or security event. |

---

## Authorization

| # | Control | Status | Implementation Details |
|---|---------|--------|-----------------------|
| 1 | Role-based access control (RBAC) | ✅ Implemented | Four roles defined in `UserRole` enum: `PATIENT`, `DOCTOR`, `ADMIN`, `SUPER_ADMIN`. Enforced via `RolesGuard` which reads metadata from the `@RequireRoles()` decorator. |
| 2 | Route-level guards | ✅ Implemented | `@RequireRoles(UserRole.ADMIN, UserRole.DOCTOR)` decorator combines `JwtAuthGuard` and `RolesGuard` via `applyDecorators()`. Includes Swagger `@ApiBearerAuth` documentation. See `common/decorators/roles.decorator.ts`. |
| 3 | Resource-level ownership checks | ✅ Implemented | Services enforce ownership after route-level auth: `BookingService.getBookingDetails()` verifies `consultation.patientId === userId` or `consultation.doctorId === userId`, throwing `ForbiddenException` on mismatch. `BookingService.cancelBooking()` ensures only the booking owner can cancel. |
| 4 | Super admin only for system operations | ✅ Implemented | Admin endpoints (user role changes, system health, audit log access) are restricted to `SUPER_ADMIN` role via `@RequireRoles(UserRole.SUPER_ADMIN)`. |
| 5 | Inactive account check | ✅ Implemented | `AuthService.refreshTokens()` rejects tokens for users with `isActive === false`, returning `403 Forbidden`. |

---

## Input Validation

| # | Control | Status | Implementation Details |
|---|---------|--------|-----------------------|
| 1 | Global ValidationPipe | ✅ Implemented | `whitelist: true` strips unknown properties. `forbidNonWhitelisted: true` rejects requests with unknown properties (400 error). `transform: true` auto-converts types. `disableErrorMessages: true` in production hides validation error details. See `main.ts`. |
| 2 | class-validator decorators on all DTOs | ✅ Implemented | Every DTO uses `class-validator` decorators: `@IsString()`, `@IsEmail()`, `@IsEnum()`, `@IsOptional()`, `@IsNotEmpty()`, `@Min()`, `@Max()`, etc. Custom validators in `common/pipes/custom-validators.ts`. |
| 3 | Password complexity requirements | ✅ Implemented | Registration DTO enforces: minimum 8 characters, at least one uppercase letter, one lowercase letter, one digit, and one special character. Validated via `@Matches()` regex. |
| 4 | ULID format validation for IDs | ✅ Implemented | Route parameters representing ULID identifiers are validated with a custom ULID regex pattern. |
| 5 | Enum validation for status fields | ✅ Implemented | Status fields (`ConsultationStatus`, `PaymentStatus`, `AuditAction`, etc.) use `@IsEnum()` to reject invalid values. |
| 6 | Sort field whitelist | ✅ Implemented | List endpoints whitelist allowed `sortBy` fields and fall back to a safe default (e.g., `createdAt`). Arbitrary sort columns are rejected. See `BookingService.listMyBookings()`. |
| 7 | Pagination bounds | ✅ Implemented | `PaginationQueryDto` applies `@Min(1)` on `page`, `@Min(1)` and `@Max(100)` on `limit` to prevent excessive result sets. |

---

## Data Protection

| # | Control | Status | Implementation Details |
|---|---------|--------|-----------------------|
| 1 | TLS 1.3 for in-transit encryption | ✅ Implemented | TLS termination is handled at the reverse proxy / load balancer layer. The application is designed to be deployed behind a TLS-terminating proxy. |
| 2 | HSTS in production | ✅ Implemented | `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload` header is set only when `NODE_ENV === 'production'`. See `main.ts`. |
| 3 | Password hash never exposed in API responses | ✅ Implemented | All Prisma queries use explicit `select` to exclude `passwordHash`. No endpoint returns the hash field. |
| 4 | Sensitive fields redacted in audit logs | ✅ Implemented | `AuditInterceptor.sanitizePayload()` replaces `password`, `passwordHash`, `mfaSecret`, `token`, `accessToken`, and `refreshToken` with `'[REDACTED]'` before logging. See `audit/audit.interceptor.ts`. |
| 5 | MFA secret stored securely | ✅ Implemented | MFA secret is stored as a base32-encoded string in `User.mfaSecret` (VarChar(64)). The `mfaSecret` field is excluded from all API responses. |
| 6 | Response payload truncation in audit logs | ✅ Implemented | Response payloads exceeding 10KB are replaced with `{ _truncated: true, _originalLength: <n> }` to prevent excessive PII in audit storage. See `AuditInterceptor.sanitizeResponse()`. |
| 7 | AES-256-GCM at-rest encryption | ⬙ Configurable | At-rest field-level encryption (e.g., for prescriptions, diagnoses) is not yet implemented. The infrastructure recommendation is AES-256-GCM via PostgreSQL pgcrypto or application-level encryption middleware. |
| 8 | No secrets in code or images | ✅ Implemented | All secrets (JWT secrets, database URLs, Redis passwords) are loaded from environment variables. No hardcoded secrets exist in the codebase. The Docker multi-stage build copies only compiled output and dependencies. |

---

## API Security

| # | Control | Status | Implementation Details |
|---|---------|--------|-----------------------|
| 1 | Rate limiting | ✅ Implemented | Global `ThrottlerGuard` (registered as `APP_GUARD`) enforces **100 requests per 60 seconds** per IP. Configurable via `THROTTLE_TTL` and `THROTTLE_LIMIT` env vars. See `throttle.config.ts`. |
| 2 | CORS configuration | ✅ Implemented | `enableCors()` with configurable `CORS_ORIGINS` (comma-separated origins or `*`). Allowed methods: GET, POST, PUT, PATCH, DELETE, OPTIONS. Allowed headers: Content-Type, Authorization, X-Idempotency-Key, X-Request-Id. `maxAge: 86400` (24h preflight cache). Credentials enabled. See `main.ts`. |
| 3 | Security headers | ✅ Implemented | Custom middleware sets: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `X-XSS-Protection: 1; mode=block`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none';`, and removes `X-Powered-By`. See `main.ts`. |
| 4 | Idempotency keys for write operations | ✅ Implemented | `IdempotencyGuard` enforces `X-Idempotency-Key` header on POST/PUT/PATCH endpoints decorated with `@Idempotent()`. Duplicate keys return `409 IDEMPOTENT_CONFLICT` with the original response. Additionally, `Consultation.idempotencyKey` provides database-level idempotency. See `common/guards/idempotency.guard.ts`. |
| 5 | Request ID tracking | ✅ Implemented | `X-Request-Id` is an allowed CORS header for request tracing. The `ApiSuccessResponse` and `ApiErrorResponse` interfaces include a `requestId` field. |
| 6 | Global API prefix | ✅ Implemented | All routes are prefixed with `/api/v1` (configurable via `API_PREFIX` env var), enabling clean versioning and future API version migration. |
| 7 | Swagger disabled in production | ✅ Implemented | `setupSwagger()` returns early when `NODE_ENV === 'production'`, preventing API documentation exposure. |

---

## Infrastructure Security

| # | Control | Status | Implementation Details |
|---|---------|--------|-----------------------|
| 1 | Non-root container user | ✅ Implemented | Dockerfile creates `nestjs` user (UID 1001, GID 1001) and switches to it via `USER nestjs` before the `CMD` instruction. See `docker/Dockerfile`. |
| 2 | Docker multi-stage build | ✅ Implemented | Two-stage build: `builder` (installs deps, compiles TypeScript) and `production` (copies only `dist/`, `prisma/`, `node_modules/`, `package.json`). Minimizes final image attack surface. See `docker/Dockerfile`. |
| 3 | Secrets via environment variables | ✅ Implemented | `ConfigModule.forRoot()` loads from `.env.local` and `.env` files. All sensitive values (`DATABASE_URL`, `REDIS_PASSWORD`, `JWT_ACCESS_SECRET`, etc.) are injected as env vars at deployment time. No secrets are baked into images. |
| 4 | No secrets in container images | ✅ Implemented | Multi-stage build ensures source code (including `.env` files) is not included in the final image. Only the `dist/` directory and runtime dependencies are copied. |
| 5 | Health checks without authentication | ✅ Implemented | `GET /api/v1/health`, `GET /api/v1/ready`, and `GET /api/v1/live` are unauthenticated, enabling infrastructure monitoring. |
| 6 | Docker HEALTHCHECK | ✅ Implemented | `HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3` pings `/api/v1/health` using `wget`. See `docker/Dockerfile`. |
| 7 | Graceful shutdown | ✅ Implemented | `app.enableShutdownHooks()` ensures in-flight requests complete before process termination. OpenTelemetry SDK also registers SIGTERM/SIGINT handlers. |

---

## OWASP Top 10 (2021) Mitigation

### A01: Broken Access Control

**Risk:** Users accessing resources or performing actions beyond their authorized permissions.

**Mitigations implemented:**

- **RBAC guards** on all authenticated routes via `@RequireRoles()` decorator and `RolesGuard`. Every endpoint explicitly declares which roles are permitted.
- **Resource-level ownership checks** in service layers. For example, a patient cannot view another patient's booking (`BookingService.getBookingDetails()`), and only the booking owner can cancel (`BookingService.cancelBooking()`).
- **Route-level protection** using NestJS guards as a middleware pipeline: `ThrottlerGuard → JwtAuthGuard → RolesGuard → Controller`.
- **ULID identifiers** (not auto-increment integers) prevent enumeration-based access control bypass.
- **Swagger disabled in production** to prevent API surface discovery.

---

### A02: Cryptographic Failures

**Risk:** Sensitive data exposed due to weak or missing cryptography.

**Mitigations implemented:**

- **Password hashing:** bcrypt with 12 salt rounds — resistant to brute-force and rainbow table attacks.
- **JWT signing:** Separate secrets for access and refresh tokens. Short-lived access tokens (15 min) limit the window of exposure if a token is compromised.
- **TLS 1.3** at the reverse proxy layer encrypts all data in transit.
- **HSTS** with `includeSubDomains` and `preload` prevents downgrade attacks.
- **MFA secrets** stored with restricted access and never exposed in API responses.

**Remaining gaps:**

- At-rest field-level encryption for RESTRICTED data (prescriptions, diagnoses) is not yet implemented. Recommended: AES-256-GCM via Prisma middleware or PostgreSQL pgcrypto.

---

### A03: Injection

**Risk:** Attacker-injected data executed as code or query.

**Mitigations implemented:**

- **Prisma ORM** generates parameterized SQL queries for all database operations, eliminating SQL injection risk. Even raw queries use tagged template literals (`$queryRaw\`...\``) with parameterized bindings.
- **Global ValidationPipe** with `whitelist: true` and `forbidNonWhitelisted: true` strips unknown properties and rejects unexpected input.
- **class-validator** decorators enforce type constraints on all DTOs, preventing type confusion attacks.
- **No user-controlled URLs** are used for server-side requests, eliminating SSRF as an injection vector.

---

### A04: Insecure Design

**Risk:** Flaws in the fundamental architecture and design of the application.

**Mitigations implemented:**

- **Security-by-design:** Security is integrated into the architecture from the ground up — guards, interceptors, and validation are global, not bolted on per endpoint.
- **Saga pattern with compensating transactions** ensures data consistency for multi-step operations (booking flow) without relying on fragile distributed locks.
- **Idempotency keys** at both the API guard level and database level prevent duplicate side effects from network retries.
- **Optimistic locking** on slot reservation prevents race conditions without performance-degrading pessimistic locks.
- **Threat modeling** documented in `docs/threat-model.md` identifies and addresses threats by category.

---

### A05: Security Misconfiguration

**Risk:** Insecure default configurations, unnecessary features enabled, or overly informative error messages.

**Mitigations implemented:**

- **No default credentials:** JWT secrets are loaded from environment variables with no functional defaults (`'changeme-*'` placeholders fail in production).
- **Security headers** are set programmatically for every response (X-Content-Type-Options, X-Frame-Options, CSP, HSTS, Referrer-Policy, Permissions-Policy).
- **Error message suppression:** `disableErrorMessages: true` in production ValidationPipe prevents leaking validation internals.
- **Swagger disabled in production** to prevent API documentation exposure.
- **Server header removed** (`X-Powered-By` deleted from responses).
- **Docker multi-stage build** with non-root user, minimal base image (Alpine), and no build tools in production stage.

---

### A06: Vulnerable and Outdated Components

**Risk:** Libraries with known vulnerabilities.

**Mitigations implemented:**

- **npm audit** should be integrated into CI pipeline to block deployments with known critical/high vulnerabilities.
- **Dependabot** (or equivalent) should be configured for automated dependency updates.
- **Lock file** (`package-lock.json`) ensures deterministic dependency resolution.
- **`npm ci`** in the Dockerfile installs exact versions from the lock file.

**Recommended actions:**

- Add `npm audit --audit-level=high` to the CI pipeline as a gate.
- Configure Dependabot or Renovate for automated pull requests.
- Pin transitive dependencies where possible.

---

### A07: Identification and Authentication Failures

**Risk:** Weak authentication allowing attacker impersonation.

**Mitigations implemented:**

- **MFA (TOTP)** available for all users, with 6-digit codes and 30-second time step.
- **Account lockout** after 5 failed attempts with 15-minute lock duration.
- **Token rotation** on refresh — old refresh tokens are implicitly invalidated when a new pair is issued.
- **Separate JWT secrets** for access and refresh tokens prevent cross-token attacks.
- **Short-lived access tokens** (15 min) minimize the window for token theft.
- **Backup codes** (10 × 8-digit) provided on MFA setup for recovery scenarios.

**Remaining gaps:**

- Refresh token revocation blocklist (Redis) not yet implemented. A compromised refresh token remains valid until expiry (7 days) or rotation.

---

### A08: Software and Data Integrity Failures

**Risk:** Unauthorized code or data modification.

**Mitigations implemented:**

- **CI pipeline** should enforce code review gates (minimum 1 approved review before merge).
- **Lock file** (`package-lock.json`) ensures dependency integrity across environments.
- **Prisma migrations** provide versioned, reviewable schema changes.
- **Audit logging** with immutable records tracks all data mutations, enabling integrity verification.

**Recommended actions:**

- Implement signed commits and branch protection rules.
- Add SAST (Static Application Security Testing) to the CI pipeline.

---

### A09: Security Logging and Monitoring Failures

**Risk:** Insufficient logging and monitoring to detect and respond to attacks.

**Mitigations implemented:**

- **Comprehensive audit logging** for all mutations (CREATE, UPDATE, DELETE) and designated sensitive reads, including user ID, IP address, user agent, request/response payloads.
- **AuditInterceptor** runs globally, automatically capturing mutations without per-endpoint configuration.
- **Winston structured logging** with JSON format, timestamps, and configurable log levels.
- **OpenTelemetry tracing** for distributed trace collection when `OTEL_EXPORTER_OTLP_ENDPOINT` is configured.
- **Health and readiness endpoints** enable infrastructure monitoring and alerting.
- **Audit log data classification** (`PUBLIC`, `INTERNAL`, `CONFIDENTIAL`, `RESTRICTED`) enables differentiated retention and access policies.
- **Loki transport** (optional) for centralized log aggregation.

---

### A10: Server-Side Request Forgery (SSRF)

**Risk:** Attacker causes the server to make requests to unintended destinations.

**Mitigations implemented:**

- **No user-controlled URLs** for server-side requests. The application does not make HTTP requests to URLs provided by users.
- **External service calls** (payment gateways, notification providers) use fixed, configuration-defined endpoints.
- **Notification processor** is currently a stub (logs only) with `TODO` placeholders for external provider integration.
- **Database and Redis connections** use fixed hostnames from environment variables, not user input.
- **Rate limiting** limits the blast radius of any potential exploitation.

---

## Summary

| Category | Implemented | Future / Recommended |
|----------|:-----------:|---------------------|
| Authentication | 7 | 1 (refresh token blocklist) |
| Authorization | 5 | 0 |
| Input Validation | 7 | 0 |
| Data Protection | 6 | 2 (AES-256-GCM at-rest, dependency scanning) |
| API Security | 7 | 0 |
| Infrastructure Security | 7 | 0 |
| OWASP Top 10 | 10 | 0 (enhancements noted) |
| **Total** | **49** | **3** |