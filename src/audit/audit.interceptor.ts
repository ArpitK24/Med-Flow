import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { Observable } from 'rxjs';
import { tap, catchError } from 'rxjs/operators';
import { AuditAction, DataClassification } from '@prisma/client';
import { AuditService } from './audit.service';
import type { JwtPayload } from '@/common/interfaces';

// ─── Metadata Keys ──────────────────────────────────────────────────────────────

export const AUDIT_RESOURCE_TYPE = 'audit:resourceType';
export const AUDIT_CLASSIFICATION = 'audit:classification';
export const AUDIT_SENSITIVE_READ = 'audit:sensitiveRead';

// ─── HTTP Method → Action Mapping ───────────────────────────────────────────────

const METHOD_ACTION_MAP: Record<string, AuditAction> = {
  POST: AuditAction.CREATE,
  PUT: AuditAction.UPDATE,
  PATCH: AuditAction.UPDATE,
  DELETE: AuditAction.DELETE,
};

// ─── Paths to skip (health/readiness endpoints) ─────────────────────────────────

const SKIP_PATTERNS: RegExp[] = [
  /\/health$/,
  /\/readiness$/,
  /\/liveness$/,
];

// ─── Interceptor ────────────────────────────────────────────────────────────────

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);

  constructor(
    private readonly auditService: AuditService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const method = request.method.toUpperCase();

    // Skip audit for health/readiness endpoints
    if (this.shouldSkip(request.path)) {
      return next.handle();
    }

    // Handle sensitive reads
    const isSensitiveRead: boolean =
      this.reflector.get<boolean>(AUDIT_SENSITIVE_READ, context.getHandler()) ??
      false;

    if (!METHOD_ACTION_MAP[method] && !isSensitiveRead) {
      // Not a mutation and not a sensitive read — skip
      return next.handle();
    }

    const action: AuditAction = isSensitiveRead
      ? AuditAction.READ
      : METHOD_ACTION_MAP[method];

    const resourceType: string =
      this.reflector.get<string>(AUDIT_RESOURCE_TYPE, context.getHandler()) ??
      this.extractResourceType(request.path);

    const resourceId: string = this.extractResourceId(request.params);
    const userId: string | undefined = this.extractUserId(request);
    const ipAddress: string | undefined = this.getClientIp(request);
    const userAgent: string | undefined = request.headers['user-agent'];
    const requestPayload: unknown = this.sanitizePayload(method, request.body);

    return next.handle().pipe(
      tap((responseBody: unknown) => {
        this.auditService.createLog({
          userId,
          action,
          resourceType,
          resourceId,
          ipAddress,
          userAgent,
          requestPayload,
          responsePayload: this.sanitizeResponse(responseBody),
          classification: this.reflector.get<DataClassification>(
            AUDIT_CLASSIFICATION,
            context.getHandler(),
          ) ?? DataClassification.INTERNAL,
        });
      }),
      catchError((error: unknown) => {
        const errorMessage = error instanceof Error ? error.message : String(error);
        this.auditService.createLog({
          userId,
          action,
          resourceType,
          resourceId,
          ipAddress,
          userAgent,
          requestPayload,
          responsePayload: { error: errorMessage },
          classification: this.reflector.get<DataClassification>(
            AUDIT_CLASSIFICATION,
            context.getHandler(),
          ) ?? DataClassification.INTERNAL,
        });
        // Re-throw the error so NestJS error handling continues
        throw error;
      }),
    );
  }

  // ─── Private Helpers ─────────────────────────────────────────────────────────

  private shouldSkip(path: string): boolean {
    return SKIP_PATTERNS.some((pattern) => pattern.test(path));
  }

  private extractResourceType(path: string): string {
    // Remove leading slash, then take the first path segment
    const segments = path.replace(/^\//, '').split('/');
    // Skip 'api' prefix if present
    const idx = segments[0] === 'api' ? 1 : 0;
    return segments[idx] ?? 'unknown';
  }

  private extractResourceId(params: Record<string, string | string[]>): string {
    // Prefer 'id' param, then 'doctorId', 'consultationId', etc.
    const id = params.id;
    if (typeof id === 'string') return id;
    for (const [key, value] of Object.entries(params)) {
      if (key.endsWith('Id') && typeof value === 'string') return value;
    }
    return 'unknown';
  }

  private extractUserId(request: Request): string | undefined {
    const user = request.user as JwtPayload | undefined;
    return user?.sub;
  }

  private getClientIp(request: Request): string | undefined {
    const xForwardedFor = request.headers['x-forwarded-for'];
    if (typeof xForwardedFor === 'string') {
      return xForwardedFor.split(',')[0].trim() || undefined;
    }
    return request.ip ?? request.socket.remoteAddress;
  }

  private sanitizePayload(method: string, body: unknown): unknown {
    if (method === 'GET' || method === 'DELETE') {
      return undefined;
    }
    if (body === undefined || body === null) {
      return undefined;
    }
    // Redact sensitive fields
    const sanitized = { ...(body as Record<string, unknown>) };
    const sensitiveKeys = ['password', 'passwordHash', 'mfaSecret', 'token', 'accessToken', 'refreshToken'];
    for (const key of sensitiveKeys) {
      if (key in sanitized) {
        sanitized[key] = '[REDACTED]';
      }
    }
    return sanitized;
  }

  private sanitizeResponse(response: unknown): unknown {
    if (response === undefined || response === null) {
      return undefined;
    }
    if (typeof response === 'string' || typeof response === 'number' || typeof response === 'boolean') {
      return response;
    }
    // For objects, limit size to prevent excessive logging
    const json = JSON.stringify(response);
    if (json.length > 10_000) {
      return { _truncated: true, _originalLength: json.length };
    }
    return response;
  }
}