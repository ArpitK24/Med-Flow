import { SetMetadata } from '@nestjs/common';

/**
 * Metadata key used to mark a route handler as requiring idempotency checks.
 */
export const IDEMPOTENT_KEY = 'idempotent';

/**
 * Method decorator that marks a route handler as idempotent.
 * When applied, the IdempotencyGuard will enforce idempotency checking
 * for the decorated endpoint (typically POST/PUT/PATCH operations).
 *
 * @example
 * ```typescript
 * @Post('payments')
 * @Idempotent()
 * createPayment(@Body() dto: CreatePaymentDto) { ... }
 * ```
 */
export function Idempotent(): MethodDecorator {
  return SetMetadata(IDEMPOTENT_KEY, true);
}