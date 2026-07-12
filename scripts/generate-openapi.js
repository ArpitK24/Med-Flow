#!/usr/bin/env node

/**
 * Amrutam Telemedicine — OpenAPI / Swagger Specification Generator
 *
 * Bootstraps the NestJS application, extracts the OpenAPI document
 * from SwaggerModule, and writes it as YAML to openapi.yaml.
 *
 * Usage: node scripts/generate-openapi.js
 *
 * Prerequisites:
 *   - Application must be built (npm run build) or ts-node must be available
 *   - DATABASE_URL and other env vars should be set (can use .env)
 */

"use strict";

const path = require("path");
const fs = require("fs");

// ─── Simple YAML Serializer ──────────────────────────────────────────────────
// Handles the subset of JSON types present in OpenAPI documents.
// No external dependency required.

function toYaml(value, indent = 0) {
  const pad = "  ".repeat(indent);

  if (value === null || value === undefined) {
    return "null";
  }

  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  if (typeof value === "number") {
    return String(value);
  }

  if (typeof value === "string") {
    // Use block scalar for multiline strings
    if (value.includes("\n")) {
      const trimmed = value.replace(/\n$/, "");
      const lines = trimmed.split("\n");
      return `|\n${lines.map((l) => pad + "  " + l).join("\n")}`;
    }
    // Quote strings that could be misinterpreted
    if (
      value === "" ||
      value === "true" ||
      value === "false" ||
      value === "null" ||
      value === "yes" ||
      value === "no" ||
      value === "on" ||
      value === "off" ||
      /^[\d]/.test(value) ||
      /[:#{}[\],&*?|>!%@`]/.test(value) ||
      value.includes("'")
    ) {
      // Use double-quoted string and escape necessary characters
      const escaped = value
        .replace(/\\/g, "\\\\")
        .replace(/"/g, '\\"')
        .replace(/\n/g, "\\n")
        .replace(/\r/g, "\\r")
        .replace(/\t/g, "\\t");
      return `"${escaped}"`;
    }
    return value;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]";
    }
    const items = value.map((item) => {
      const serialized = toYaml(item, indent + 1);
      if (typeof item === "object" && item !== null && !Array.isArray(item)) {
        return `${pad}- ${serialized.trimStart()}`;
      }
      return `${pad}- ${serialized}`;
    });
    return items.join("\n");
  }

  if (typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 0) {
      return "{}";
    }
    const entries = keys.map((key) => {
      const val = value[key];
      const serialized = toYaml(val, indent + 1);
      // If the value is a multi-line string or object/array, put on next line
      if (
        (typeof val === "object" && val !== null) ||
        (typeof val === "string" && val.includes("\n"))
      ) {
        return `${pad}${key}:\n${pad}  ${serialized.trimStart()}`;
      }
      return `${pad}${key}: ${serialized}`;
    });
    return entries.join("\n");
  }

  return String(value);
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const outputPath = path.resolve(__dirname, "..", "openapi.yaml");

  console.log("[generate-openapi] Bootstrapping NestJS application...");

  // Register ts-node so we can import TypeScript sources directly
  try {
    require("ts-node/register");
    require("tsconfig-paths/register");
  } catch {
    // If ts-node is not available, try to use compiled output
    console.log(
      "[generate-openapi] ts-node not available, will attempt to use compiled sources",
    );
  }

  // Set environment to ensure Swagger is enabled (it's disabled in production)
  process.env.NODE_ENV = "development";

  // Import NestJS and application modules
  let NestFactory, SwaggerModule, DocumentBuilder, AppModule;

  try {
    const nestCore = require("@nestjs/core");
    NestFactory = nestCore.NestFactory;

    const nestSwagger = require("@nestjs/swagger");
    SwaggerModule = nestSwagger.SwaggerModule;
    DocumentBuilder = nestSwagger.DocumentBuilder;

    // Try to import AppModule - works with ts-node or if path aliases are resolved
    AppModule = require("../src/app.module").AppModule;
  } catch {
    console.error(
      "[generate-openapi] Failed to import application modules. " +
        "Make sure dependencies are installed (npm ci) and Prisma client is generated (npx prisma generate).",
    );
    process.exit(1);
  }

  let app;
  try {
    app = await NestFactory.create(AppModule, {
      bufferLogs: true,
      logger: ["error", "warn"],
    });

    // Build Swagger document (same config as main.ts)
    const config = new DocumentBuilder()
      .setTitle("Amrutam Telemedicine API")
      .setDescription(
        "Production-grade telemedicine backend API for Amrutam Health platform. " +
          "Includes authentication, doctor management, booking, consultations, prescriptions, and more.",
      )
      .setVersion("1.0.0")
      .addBearerAuth(
        { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        "access-token",
      )
      .addBearerAuth(
        { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        "refresh-token",
      )
      .addTag("Health", "Health check and readiness endpoints")
      .addTag("Auth", "Authentication and authorisation")
      .addTag("Users", "User and profile management")
      .addTag("Doctors", "Doctor profiles, specialisations, and availability")
      .addTag("Bookings", "Appointment booking and slot management")
      .addTag("Consultations", "Consultation lifecycle and management")
      .addTag("Prescriptions", "Prescription creation and retrieval")
      .addTag("Search", "Doctor and specialisation search")
      .addTag("Admin", "Administrative operations")
      .addTag("Audit", "Audit log retrieval")
      .build();

    const document = SwaggerModule.createDocument(app, config);

    // Convert to YAML and write
    const yaml = toYaml(document);
    fs.writeFileSync(outputPath, yaml, "utf-8");

    console.log(`[generate-openapi] OpenAPI spec written to ${outputPath}`);
    console.log(
      `[generate-openapi] Document contains ${Object.keys(document.paths || {}).length} paths`,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[generate-openapi] Failed to generate spec: ${message}`);
    process.exit(1);
  } finally {
    if (app) {
      await app.close();
      console.log("[generate-openapi] Application shut down.");
    }
  }
}

main().catch((err) => {
  console.error("[generate-openapi] Unexpected error:", err);
  process.exit(1);
});