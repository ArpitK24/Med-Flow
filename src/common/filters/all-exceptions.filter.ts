import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ulid } from 'ulid';
import winston from 'winston';
import type { ApiErrorResponse } from '../interfaces';

/**
 * Winston logger instance configured for structured JSON output.
 * In production, transports can be extended with Loki, File, etc.
 */
const logger: winston.Logger = winston.createLogger({
  level: 'error',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    winston.format.json(),
  ),
  defaultMeta: { service: 'amrutam-telemedicine' },
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.json(),
      ),
    }),
  ],
});

/** Map of Prisma error codes to HTTP status codes and messages. */
const PRISMA_ERROR_MAP: Record<
  string,
  { status: HttpStatus; message: string }
> = {
  P2002: {
    status: HttpStatus.CONFLICT,
    message: 'A unique constraint violation occurred. The record already exists.',
  },
  P2025: {
    status: HttpStatus.NOT_FOUND,
    message: 'The requested record was not found.',
  },
};

/**
 * Global exception filter that catches all exceptions and returns
 * a standardized `ApiErrorResponse` format.
 *
 * Handles:
 * - HttpException: extracts status and response
 * - PrismaClientKnownRequestError: maps known error codes to HTTP statuses
 * - Unknown errors: returns 500 Internal Server Error
 *
 * All responses include a `requestId` (from X-Request-Id header or generated ULID).
 * Errors are logged as structured JSON via Winston.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<Request>();
    const response = ctx.getResponse<Response>();
    const requestId: string =
      (request.headers['x-request-id'] as string) ?? ulid();

    const { status, errorResponse } = this.buildErrorResponse(exception);

    const body: ApiErrorResponse = {
      success: false,
      error: errorResponse,
      timestamp: new Date().toISOString(),
      requestId,
    };

    this.logError(exception, request, status, requestId);

    response.status(status).json(body);
  }

  /**
   * Builds the error response object from any thrown exception.
   */
  private buildErrorResponse(
    exception: unknown,
  ): { status: number; errorResponse: ApiErrorResponse['error'] } {
    if (exception instanceof HttpException) {
      const status: number = exception.getStatus();
      const exceptionResponse = exception.getResponse();

      if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const resp = exceptionResponse as Record<string, unknown>;
        return {
          status,
          errorResponse: {
            code: this.toErrorCode(status),
            message: (resp.message as string) ?? exception.message,
            details: resp.details ?? resp,
          },
        };
      }

      return {
        status,
        errorResponse: {
          code: this.toErrorCode(status),
          message: exception.message,
        },
      };
    }

    if (this.isPrismaKnownError(exception)) {
      const prismaError = exception as Prisma.PrismaClientKnownRequestError;
      const mapped = PRISMA_ERROR_MAP[prismaError.code] ?? {
        status: HttpStatus.INTERNAL_SERVER_ERROR,
        message: 'A database error occurred.',
      };

      return {
        status: mapped.status,
        errorResponse: {
          code: `PRISMA_${prismaError.code}`,
          message: mapped.message,
          details: {
            prismaCode: prismaError.code,
            meta: prismaError.meta,
            target: prismaError.meta?.target,
          },
        },
      };
    }

    // Unknown / unexpected errors
    const message =
      exception instanceof Error ? exception.message : 'An unexpected error occurred';

    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      errorResponse: {
        code: 'INTERNAL_SERVER_ERROR',
        message: process.env.NODE_ENV === 'production' ? message : message,
        details:
          exception instanceof Error
            ? { name: exception.name, stack: exception.stack }
            : { value: String(exception) },
      },
    };
  }

  /**
   * Converts an HTTP status code to a machine-readable error code string.
   */
  private toErrorCode(status: number): string {
    const codeMap: Record<number, string> = {
      400: 'BAD_REQUEST',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      404: 'NOT_FOUND',
      409: 'CONFLICT',
      422: 'UNPROCESSABLE_ENTITY',
      429: 'TOO_MANY_REQUESTS',
      500: 'INTERNAL_SERVER_ERROR',
      502: 'BAD_GATEWAY',
      503: 'SERVICE_UNAVAILABLE',
    };
    return codeMap[status] ?? `HTTP_${status}`;
  }

  /**
   * Type guard to check if an exception is a PrismaClientKnownRequestError.
   */
  private isPrismaKnownError(exception: unknown): boolean {
    return (
      exception instanceof Error &&
      'code' in exception &&
      typeof (exception as Record<string, unknown>).code === 'string' &&
      ['P2002', 'P2025', 'P2003', 'P2014', 'P2015'].includes(
        (exception as Record<string, unknown>).code as string,
      )
    );
  }

  /**
   * Logs the error with structured metadata via Winston.
   */
  private logError(
    exception: unknown,
    request: Request,
    status: number,
    requestId: string,
  ): void {
    const error = exception instanceof Error ? exception : new Error(String(exception));

    logger.error({
      message: error.message,
      stack: error.stack,
      requestId,
      statusCode: status,
      method: request.method,
      url: request.url,
      ip: request.ip,
      userAgent: request.get('user-agent'),
      timestamp: new Date().toISOString(),
    });
  }
}