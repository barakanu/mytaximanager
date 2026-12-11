import { config } from "dotenv";
import { fileURLToPath } from "node:url";
import { defineConfig } from "prisma/config";

config({ path: fileURLToPath(new URL("../../.env", import.meta.url)) });

export default defineConfig({
  schema: "prisma/schema.prisma",
  // `prisma db seed` runs what `pnpm db:seed` runs. `migrate reset` does not
  // seed: it drops the public schema — grants and default privileges with it —
  // so `pnpm db:reset` provisions the roles before it seeds, or the seed would
  // arrive at a database its own role cannot write to.
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  // The CLI migrates, so it runs as the owner. The fallback keeps
  // `prisma generate` working from a checkout that has only the application
  // URL — generate never opens a connection.
  datasource: { url: process.env["DATABASE_ADMIN_URL"] || process.env["DATABASE_URL"] },
});
