import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable, map } from 'rxjs';
import { ulid } from 'ulid';
import type { ApiSuccessResponse } from '../interfaces';

/** Shape of a controller return value that already contains data and meta. */
interface WrappedResponse<T> {
  data: T;
  meta?: ApiSuccessResponse<T>['meta'];
}

/**
 * Interceptor that wraps all successful controller responses in a
 * standardized `ApiSuccessResponse` envelope.
 *
 * If the controller returns an object with `{ data, meta }` shape,
 * the interceptor uses those fields directly. Otherwise, the return
 * value is wrapped as `data`.
 *
 * Every response includes:
 * - `success: true`
 * - `data`: the response payload
 * - `meta`: pagination metadata (if present)
 * - `timestamp`: ISO 8601 timestamp
 * - `requestId`: from X-Request-Id header or a generated ULID
 *
 * @example
 * ```typescript
 * // Controller returns:
 * { items: [...], total: 100 }
 *
 * // Interceptor transforms to:
 * { success: true, data: { items: [...], total: 100 }, timestamp: '...', requestId: '...' }
 * ```
 */
@Injectable()
export class ResponseTransformInterceptor<T>
  implements NestInterceptor<T, ApiSuccessResponse<T>>
{
  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiSuccessResponse<T>> {
    const request = context.switchToHttp().getRequest<Request>();
    const requestId: string =
      (request.headers['x-request-id'] as string) ?? ulid();

    return next.handle().pipe(
      map((data: T): ApiSuccessResponse<T> => {
        const timestamp: string = new Date().toISOString();

        if (
          data !== null &&
          typeof data === 'object' &&
          'data' in (data as object)
        ) {
          const wrapped = data as unknown as WrappedResponse<T>;

          return {
            success: true,
            data: wrapped.data,
            meta: wrapped.meta,
            timestamp,
            requestId,
          };
        }

        return {
          success: true,
          data,
          timestamp,
          requestId,
        };
      }),
    );
  }
}