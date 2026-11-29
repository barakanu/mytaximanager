/**
 * Prisma config for the migrate container.
 *
 * Kept as plain ESM so the one-shot image does not need a TypeScript loader —
 * the checkout continues to use `prisma.config.ts` for local development.
 */
import process from "node:process";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: process.env["DATABASE_ADMIN_URL"] || process.env["DATABASE_URL"],
  },
});
