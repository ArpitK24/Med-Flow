import {
  BadRequestException,
  CanActivate,
  ExecutionContext,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { IDEMPOTENT_KEY } from '../decorators/idempotency.decorator';

/** Default TTL for idempotency cache entries in milliseconds (1 hour). */
const DEFAULT_TTL_MS = 60 * 60 * 1000;

interface IdempotencyCacheEntry {
  response: unknown;
  expiresAt: number;
}

/**
 * Exception thrown when an idempotency key has already been processed.
 * The client should retrieve the original result instead of re-submitting.
 */
export class IdempotentConflictException extends BadRequestException {
  constructor(message: string, private readonly cachedResponse: unknown) {
    super({
      statusCode: 409,
      message,
      error: 'IDEMPOTENT_CONFLICT',
      originalResponse: cachedResponse,
    });
  }

  public getCachedResponse(): unknown {
    return this.cachedResponse;
  }
}

/**
 * Guard that enforces idempotency on decorated route handlers.
 *
 * For POST, PUT, and PATCH methods, the `X-Idempotency-Key` header is required.
 * The guard uses an in-memory Map with TTL-based expiration to track processed keys.
 *
 * In production, replace the in-memory store with Redis via the REDIS client.
 *
 * @example
 * ```typescript
 * @Post('payments')
 * @Idempotent()
 * @UseGuards(IdempotencyGuard)
 * createPayment() { ... }
 * ```
 */
@Injectable()
export class IdempotencyGuard implements CanActivate {
  private readonly cache: Map<string, IdempotencyCacheEntry> = new Map();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isIdempotent = this.reflector.getAllAndOverride<boolean>(IDEMPOTENT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!isIdempotent) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request & { idempotencyKey?: string }>();
    const method: string = request.method.toUpperCase();

    if (!['POST', 'PUT', 'PATCH'].includes(method)) {
      return true;
    }

    const idempotencyKey: string | undefined = request.headers['x-idempotency-key'] as
      | string
      | undefined;

    if (!idempotencyKey) {
      throw new BadRequestException(
        'X-Idempotency-Key header is required for this operation',
      );
    }

    if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) {
      throw new BadRequestException(
        'X-Idempotency-Key header must be a non-empty string',
      );
    }

    this.evictExpiredEntries();

    const existing: IdempotencyCacheEntry | undefined = this.cache.get(idempotencyKey);
    if (existing) {
      throw new IdempotentConflictException(
        'This request has already been processed. Use the original response.',
        existing.response,
      );
    }

    // Attach the key to the request so the response interceptor can cache the result
    request.idempotencyKey = idempotencyKey;

    return true;
  }

  /**
   * Stores the response for an idempotency key in the cache.
   * Call this from a response interceptor after the handler completes.
   */
  storeResult(key: string, response: unknown, ttlMs: number = DEFAULT_TTL_MS): void {
    this.evictExpiredEntries();
    this.cache.set(key, {
      response,
      expiresAt: Date.now() + ttlMs,
    });
  }

  /**
   * Removes expired entries from the cache to prevent memory leaks.
   */
  private evictExpiredEntries(): void {
    const now: number = Date.now();
    for (const [key, entry] of this.cache.entries()) {
      if (entry.expiresAt <= now) {
        this.cache.delete(key);
      }
    }
  }
}