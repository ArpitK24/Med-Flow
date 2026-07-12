import { Global, Module, Provider } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IdempotencyGuard } from './guards/idempotency.guard';
import { RolesGuard } from './guards/roles.guard';
import { AllExceptionsFilter } from './filters/all-exceptions.filter';
import { LoggingInterceptor } from './interceptors/logging.interceptor';
import { ResponseTransformInterceptor } from './interceptors/response-transform.interceptor';

/**
 * List of providers (guards, filters, interceptors) available globally.
 * These are registered as providers so they can be injected anywhere,
 * but controllers must still explicitly use `@UseGuards()` or `APP_GUARD`
 * to activate them.
 */
const PROVIDERS: Provider[] = [
  Reflector,
  RolesGuard,
  IdempotencyGuard,
  AllExceptionsFilter,
  LoggingInterceptor,
  ResponseTransformInterceptor,
];

/**
 * Global module that provides shared infrastructure:
 * - **Guards**: `RolesGuard`, `IdempotencyGuard`
 * - **Filters**: `AllExceptionsFilter`
 * - **Interceptors**: `LoggingInterceptor`, `ResponseTransformInterceptor`
 *
 * As a `@Global()` module, these providers are available for injection
 * across the entire application without re-importing `CommonModule`.
 *
 * @example
 * ```typescript
 * // In main.ts, register the global filter:
 * app.useGlobalFilter(app.get(AllExceptionsFilter));
 *
 * // In main.ts, register the global interceptors:
 * app.useGlobalInterceptors(
 *   app.get(LoggingInterceptor),
 *   app.get(ResponseTransformInterceptor),
 * );
 *
 * // In controllers, use guards directly:
 * @UseGuards(RolesGuard)
 * @Get('users')
 * getUsers() { ... }
 * ```
 */
@Global()
@Module({
  providers: PROVIDERS,
  exports: [RolesGuard, IdempotencyGuard, AllExceptionsFilter, LoggingInterceptor, ResponseTransformInterceptor],
})
export class CommonModule {}