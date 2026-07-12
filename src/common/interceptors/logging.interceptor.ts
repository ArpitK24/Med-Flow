import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import type { Request } from 'express';
import { Observable, tap } from 'rxjs';

/**
 * Interceptor that logs HTTP request/response information for every
 * handled request.
 *
 * Logs the request method, URL path, response status code, and duration
 * in milliseconds using the NestJS built-in Logger.
 *
 * Output format: `[HTTP] METHOD /path - statusCode - durationMs`
 *
 * @example
 * ```
 * [HTTP] POST /api/v1/consultations - 201 - 142ms
 * [HTTP] GET  /api/v1/doctors?page=1 - 200 - 38ms
 * ```
 */
@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const { method, url } = request;
    const startTime: number = Date.now();

    return next.handle().pipe(
      tap({
        next: (): void => {
          const response = context.switchToHttp().getResponse<{
            statusCode: number;
          }>();
          const durationMs: number = Date.now() - startTime;
          const statusCode: number = response.statusCode;

          this.logger.log(
            `${method} ${url} - ${statusCode} - ${durationMs}ms`,
          );
        },
        error: (error: Error): void => {
          const durationMs: number = Date.now() - startTime;
          const statusCode: number =
            'getStatus' in error
              ? (error as { getStatus: () => number }).getStatus()
              : 500;

          this.logger.error(
            `${method} ${url} - ${statusCode} - ${durationMs}ms - ${error.message}`,
            error.stack,
          );
        },
      }),
    );
  }
}