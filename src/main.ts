/**
 * Amrutam Telemedicine — Application Bootstrap
 *
 * This file initializes the NestJS application with:
 * - OpenTelemetry tracing (when OTEL env vars are present)
 * - Winston-based structured logging
 * - Swagger / OpenAPI documentation
 * - Security headers middleware
 * - Global validation pipes
 * - CORS configuration
 * - Graceful shutdown support
 */

import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger as NestLogger } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import type { INestApplication, LoggerService } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Request, Response, NextFunction } from 'express';
import * as winston from 'winston';

import { AppModule } from '@/app.module';

// ─── OpenTelemetry Setup ───────────────────────────────────────────────────────

function setupOpenTelemetry(): void {
  const otlpEndpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

  if (!otlpEndpoint) {
    console.log(
      '[OTEL] No OTEL_EXPORTER_OTLP_ENDPOINT set — skipping OpenTelemetry initialisation. ' +
        'Traces will not be exported.',
    );
    return;
  }

  // Dynamic import to avoid hard-failing when OTEL packages are not installed
  import('@opentelemetry/sdk-node')
    .then(({ NodeSDK }) => {
      import('@opentelemetry/auto-instrumentations-node')
        .then(({ getNodeAutoInstrumentations }) => {
          import('@opentelemetry/exporter-trace-otlp-grpc')
            .then(({ OTLPTraceExporter }) => {
              const sdk = new NodeSDK({
                traceExporter: new OTLPTraceExporter(),
                instrumentations: [getNodeAutoInstrumentations()],
              });

              sdk.start();

              const gracefulShutdown = async (): Promise<void> => {
                try {
                  await sdk.shutdown();
                  console.log('[OTEL] SDK shut down successfully');
                } catch (err: unknown) {
                  const msg = err instanceof Error ? err.message : String(err);
                  console.error(`[OTEL] Error shutting down SDK: ${msg}`);
                }
              };

              process.on('SIGTERM', gracefulShutdown);
              process.on('SIGINT', gracefulShutdown);

              console.log(`[OTEL] SDK initialised — exporting to ${otlpEndpoint}`);
            })
            .catch((err: Error) => {
              console.error(`[OTEL] Failed to import OTLP exporter: ${err.message}`);
            });
        })
        .catch((err: Error) => {
          console.error(`[OTEL] Failed to import auto-instrumentations: ${err.message}`);
        });
    })
    .catch((err: Error) => {
      console.error(`[OTEL] Failed to import SDK Node: ${err.message}`);
    });
}

// ─── Winston Logger ────────────────────────────────────────────────────────────

/**
 * Adapter that wraps a winston.Logger so it satisfies NestJS's LoggerService interface.
 * Winston's `.log(level, msg)` differs from NestJS's `.log(msg)`, so we bridge that.
 */
class WinstonLoggerAdapter implements LoggerService {
  private readonly winston: winston.Logger;

  constructor(winstonInstance: winston.Logger) {
    this.winston = winstonInstance;
  }

  log(message: unknown, ...optionalParams: unknown[]): void {
    this.winston.info(String(message), ...optionalParams);
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    this.winston.error(String(message), ...optionalParams);
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    this.winston.warning(String(message), ...optionalParams);
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    this.winston.debug(String(message), ...optionalParams);
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    this.winston.verbose(String(message), ...optionalParams);
  }
}

function createWinstonLogger(): LoggerService {
  const logLevel = process.env.LOG_LEVEL ?? 'info';

  const consoleTransport = new winston.transports.Console({
    format: winston.format.combine(
      winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss.SSS' }),
      winston.format.errors({ stack: true }),
      winston.format.json(),
    ),
  });

  const transports: winston.transport[] = [consoleTransport];

  // Optional: Loki transport when LOKI_URL is configured
  if (process.env.LOKI_URL) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { LokiTransport } = require('winston-loki');
      transports.push(
        new LokiTransport({
          host: process.env.LOKI_URL,
          labels: { app: 'amrutam-telemedicine' },
          json: true,
          format: winston.format.json(),
          level: logLevel,
        }),
      );
    } catch {
      console.warn('[Winston] winston-loki transport configured but package not available');
    }
  }

  const winstonInstance = winston.createLogger({
    level: logLevel,
    defaultMeta: {
      service: 'amrutam-telemedicine',
      environment: process.env.NODE_ENV ?? 'development',
    },
    transports,
    exitOnError: false,
  });

  return new WinstonLoggerAdapter(winstonInstance);
}

// ─── Security Headers Middleware ────────────────────────────────────────────────

function securityHeadersMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  // Prevent MIME-type sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Clickjacking protection
  res.setHeader('X-Frame-Options', 'DENY');
  // XSS protection (legacy, but still useful for older browsers)
  res.setHeader('X-XSS-Protection', '1; mode=block');
  // Referrer policy
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // HSTS — only in production
  if (process.env.NODE_ENV === 'production') {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains; preload',
    );
  }
  // Permissions policy (formerly Feature-Policy)
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=()',
  );
  // Content-Security-Policy — restrictive baseline
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none';",
  );
  // Remove server header
  res.removeHeader('X-Powered-By');

  next();
}

// ─── CORS Origin Parsing ───────────────────────────────────────────────────────

function parseCorsOrigins(corsOriginsEnv: string): string[] | boolean {
  if (!corsOriginsEnv || corsOriginsEnv === '*') {
    return true; // allow all
  }
  return corsOriginsEnv.split(',').map((origin) => origin.trim());
}

// ─── Swagger Setup ─────────────────────────────────────────────────────────────

function setupSwagger(app: INestApplication): void {
  const nodeEnv = process.env.NODE_ENV ?? 'development';

  if (nodeEnv === 'production') {
    return; // no Swagger in production
  }

  const config = new DocumentBuilder()
    .setTitle('Amrutam Telemedicine API')
    .setDescription(
      'Production-grade telemedicine backend API for Amrutam Health platform. ' +
        'Includes authentication, doctor management, booking, consultations, prescriptions, and more.',
    )
    .setVersion('1.0.0')
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'access-token',
    )
    .addBearerAuth(
      { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      'refresh-token',
    )
    .addTag('Health', 'Health check and readiness endpoints')
    .addTag('Auth', 'Authentication and authorisation')
    .addTag('Users', 'User and profile management')
    .addTag('Doctors', 'Doctor profiles, specialisations, and availability')
    .addTag('Bookings', 'Appointment booking and slot management')
    .addTag('Consultations', 'Consultation lifecycle and management')
    .addTag('Prescriptions', 'Prescription creation and retrieval')
    .addTag('Search', 'Doctor and specialisation search')
    .addTag('Admin', 'Administrative operations')
    .addTag('Audit', 'Audit log retrieval')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document, {
    swaggerOptions: {
      persistAuthorization: true,
      tagsSorter: 'alpha',
      operationsSorter: 'method',
    },
  });
}

// ─── Application Bootstrap ─────────────────────────────────────────────────────

async function bootstrap(): Promise<void> {
  const logger: LoggerService = createWinstonLogger();
  const app: INestApplication = await NestFactory.create<NestExpressApplication>(
    AppModule,
    {
      bufferLogs: true,
    },
  );

  // Use Winston as the NestJS logger
  app.useLogger(logger);

  const nestLogger = new NestLogger('Bootstrap');

  try {
    // ── Global prefix ────────────────────────────────────────────────────────
    const apiPrefix = process.env.API_PREFIX ?? 'api/v1';
    app.setGlobalPrefix(apiPrefix, {
      exclude: [],
    });

    // ── CORS ─────────────────────────────────────────────────────────────────
    const corsOriginsEnv = process.env.CORS_ORIGINS ?? 'http://localhost:3000';
    const corsOrigins = parseCorsOrigins(corsOriginsEnv);

    app.enableCors({
      origin: corsOrigins,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: [
        'Content-Type',
        'Authorization',
        'X-Idempotency-Key',
        'X-Request-Id',
      ],
      credentials: true,
      maxAge: 86400, // 24h preflight cache
    });

    // ── Security headers (helmet-like) ───────────────────────────────────────
    app.use(securityHeadersMiddleware);

    // ── Global validation pipe ───────────────────────────────────────────────
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true, // strip unknown properties
        forbidNonWhitelisted: true, // reject unknown properties
        transform: true, // auto-transform types
        disableErrorMessages: process.env.NODE_ENV === 'production',
        transformOptions: {
          enableImplicitConversion: true,
        },
      }),
    );

    // ── Swagger ──────────────────────────────────────────────────────────────
    setupSwagger(app);

    // ── Graceful shutdown ────────────────────────────────────────────────────
    app.enableShutdownHooks();

    // ── Start listening ──────────────────────────────────────────────────────
    const port = parseInt(process.env.PORT ?? '3000', 10);
    await app.listen(port);

    const nodeEnv = process.env.NODE_ENV ?? 'development';
    nestLogger.log(
      `🚀 Amrutam Telemedicine API running on http://localhost:${port}/${apiPrefix}`,
      'Bootstrap',
    );
    nestLogger.log(`📦 Environment: ${nodeEnv}`, 'Bootstrap');

    if (nodeEnv !== 'production') {
      nestLogger.log(
        `📖 Swagger docs: http://localhost:${port}/api/docs`,
        'Bootstrap',
      );
    }

    nestLogger.log(
      `❤️‍🩹 Health: http://localhost:${port}/${apiPrefix}/health`,
      'Bootstrap',
    );
    nestLogger.log(
      `✅ Readiness: http://localhost:${port}/${apiPrefix}/ready`,
      'Bootstrap',
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    nestLogger.error(`Failed to bootstrap application: ${message}`, undefined, 'Bootstrap');
    process.exit(1);
  }
}

// ─── Entry Point ───────────────────────────────────────────────────────────────

// Initialise OpenTelemetry BEFORE bootstrapping the app
// so that instrumentation captures the startup process
setupOpenTelemetry();

// Bootstrap the NestJS application
void bootstrap();