/**
 * One disposable database and one standalone server per Playwright worker.
 *
 * A single Next process holds one DATABASE_URL, so parallel files cannot share
 * it. This clones the migrated (and, in CI, seeded) database, then starts one
 * `server.js` per worker on consecutive ports from E2E_PORT (default 3011).
 */

import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { connect } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cloneDisposableDatabases } from "../packages/database/src/owner/clone-databases.ts";
import { loadCheckoutEnv } from "../packages/database/src/owner/env.ts";
import { applyE2eEnvOverrides } from "./e2e-env.ts";
import { e2eBasePort, e2eOrigin, e2eWorkerUrls } from "./e2e-workers.ts";
import { resolveTool } from "./lib/resolve-tool.ts";
import { endToEndWorkers } from "./suite-workers.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const serverJs = join(repoRoot, "apps/web/.next/standalone/apps/web/server.js");

export default async function globalSetup(): Promise<() => Promise<void>> {
  // The two steps the configuration takes first; taking them again changes
  // nothing. The suite's password is not settled here: the configuration has
  // done it in this process already, the servers started below seed nothing,
  // and the rule that judges a password is the domain's, which resolves from
  // `apps/web` and not from this folder.
  await loadCheckoutEnv();
  applyE2eEnvOverrides();

  if (process.env.PLAYWRIGHT_BASE_URL) {
    return async () => {};
  }

  const workers = endToEndWorkers();

  if (!process.env.PLAYWRIGHT_SKIP_BUILD) {
    const build = spawnSync(resolveTool("pnpm"), ["--filter", "@mtm/web", "run", "build"], {
      cwd: repoRoot,
      stdio: "inherit",
    });
    if (build.status !== 0) throw new Error("next build failed for the end-to-end suite");
    const assemble = spawnSync("/bin/sh", [join(repoRoot, "scripts/assemble-standalone.sh")], {
      cwd: repoRoot,
      stdio: "inherit",
    });
    if (assemble.status !== 0) throw new Error("assemble-standalone.sh failed");
  }

  if (!existsSync(serverJs)) {
    throw new Error(
      `${serverJs} is missing. Run \`pnpm --filter @mtm/web run build\` and ` +
        "`sh scripts/assemble-standalone.sh`, or omit PLAYWRIGHT_SKIP_BUILD.",
    );
  }

  const templateUrl = process.env.DATABASE_ADMIN_URL;
  if (!templateUrl) throw new Error("DATABASE_ADMIN_URL is required to clone worker databases");

  await cloneDisposableDatabases({
    ownerUrl: templateUrl,
    templateUrl,
    targetUrls: Array.from(
      { length: workers },
      (_, index) => e2eWorkerUrls(process.env, index).adminUrl,
    ),
  });

  const reuse = process.env.E2E_REUSE_SERVER === "1";
  const children: ChildProcess[] = [];
  const answering: Promise<void>[] = [];

  try {
    for (let index = 0; index < workers; index++) {
      const origin = e2eOrigin(index);
      const port = e2eBasePort() + index;

      // A server already answering on the port is refused, not reused: the one
      // a stopped run left behind still serves the build it was started on, and
      // the server started here would fail to bind while the health check was
      // answered by that one — the suite would pass or fail on it without a
      // word. `E2E_REUSE_SERVER=1` keeps one up between runs, knowingly.
      if (await isListening(port)) {
        if (reuse && (await isUp(origin))) continue;
        throw new Error(
          `Something already listens on ${origin}, and the end-to-end suite starts its own ` +
            "server there. Stop it, name another first port with E2E_PORT, or set " +
            "E2E_REUSE_SERVER=1 to run against a server left up on purpose.",
        );
      }

      const pair = e2eWorkerUrls(process.env, index);
      const child = spawn(process.execPath, [serverJs], {
        cwd: repoRoot,
        env: {
          ...process.env,
          HOSTNAME: "127.0.0.1",
          PORT: String(port),
          APP_URL: origin,
          DATABASE_URL: pair.serverUrl,
          DATABASE_ADMIN_URL: pair.adminUrl,
          MTM_PG_POOL_MAX: process.env.MTM_PG_POOL_MAX ?? "4",
          MTM_ARGON2_MEMORY_KIB: process.env.MTM_ARGON2_MEMORY_KIB ?? "1024",
          MTM_SKIP_BREACHED_PASSWORD_CHECK: "1",
          MTM_SKIP_WEBAUTHN_ENROLLMENT: "1",
          // Each spec file resets the database behind this server; a cached
          // Settings row would carry the last file's terms into the next.
          MTM_SETTINGS_CACHE: "off",
        },
        stdio: "inherit",
      });
      children.push(child);
      const waiting = waitForHealth(origin, child);
      // Awaited below with the others. Until then a server that dies while a
      // later one is being started must not be a rejection nobody holds.
      waiting.catch(() => undefined);
      answering.push(waiting);
    }
    // Started together, awaited together: each is a process of its own.
    await Promise.all(answering);
  } catch (error) {
    // Nothing is returned to tear down when the setup fails, so the servers
    // already started are stopped here rather than left holding their ports,
    // and each wait is let finish on the server it lost: the refusal reported
    // is the first one, not a rejection nobody was listening for.
    await Promise.all(children.map((child) => stop(child)));
    await Promise.allSettled(answering);
    throw error;
  }

  return async () => {
    await Promise.all(children.map((child) => stop(child)));
  };
}

/** Whether anything accepts a connection on the port, whatever it answers. */
function isListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: "127.0.0.1", port });
    const answer = (listening: boolean) => {
      socket.destroy();
      resolve(listening);
    };
    socket.setTimeout(500, () => answer(false));
    socket.once("connect", () => answer(true));
    socket.once("error", () => answer(false));
  });
}

async function isUp(origin: string): Promise<boolean> {
  try {
    const response = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForHealth(origin: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (hasExited(child)) {
      throw new Error(
        `End-to-end server for ${origin} exited with ${child.exitCode ?? child.signalCode}`,
      );
    }
    if (await isUp(origin)) return;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`End-to-end server for ${origin} did not answer /api/health`);
}

/** Ended by itself or by a signal: a killed process has no exit code. */
function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function stop(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (hasExited(child)) {
      resolve();
      return;
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill("SIGTERM");
  });
}
