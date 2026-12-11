/**
 * Holds the compose files to the hardening they declare.
 *
 * Nothing here runs Docker: the files are parsed (YAML merge keys resolved, as
 * Compose does) and read. It catches the edits that quietly undo a guarantee —
 * a new service without log rotation or with every capability, the owner's
 * password handed back to the app through `env_file`, a development port
 * published on every interface, a third router onto the object store, the
 * Docker socket mounted into a service of the stack.
 *
 * The edge itself is the host's, and is held to its own hardening outside this
 * repository.
 *
 *   node --test scripts/compose-hardening.test.mjs
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import {
  FOREIGN_SECRETS,
  FOREIGN_SECRET_PREFIXES,
} from "../packages/platform/src/security/foreign-secrets.ts";
import { DEFAULT_BACKUP_RETENTION_DAYS } from "../packages/platform/src/security/production-env.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (file) => parse(readFileSync(join(root, file), "utf8"), { merge: true });

const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8")
  .split("\n")
  .filter((line) => !line.trimStart().startsWith("#"))
  .join("\n");
const production = load("docker-compose.yml");
const development = load("docker-compose.dev.yml");
const services = Object.entries(production.services);

/** The names of the routers one service of the stack declares in its labels. */
const routersOf = (service) => [
  ...new Set(
    Object.keys(production.services[service].labels)
      .filter((key) => key.startsWith("traefik.http.routers."))
      .map((key) => key.split(".")[3]),
  ),
];

/** An image pinned by tag and digest, so a moved tag cannot change what runs. */
const PINNED = /^[a-z0-9./-]+:[A-Za-z0-9._-]+@sha256:[0-9a-f]{64}$/;

describe("docker-compose.yml", () => {
  it("rotates every service's logs", () => {
    for (const [name, service] of services) {
      assert.equal(service.logging?.driver, "json-file", `${name}: json-file logging`);
      assert.ok(service.logging.options["max-size"], `${name}: max-size`);
      assert.ok(service.logging.options["max-file"], `${name}: max-file`);
    }
  });

  it("drops every capability and forbids gaining new privileges", () => {
    for (const [name, service] of services) {
      assert.deepEqual(service.cap_drop, ["ALL"], `${name}: cap_drop ALL`);
      assert.ok(
        service.security_opt?.includes("no-new-privileges=true"),
        `${name}: no-new-privileges`,
      );
      assert.ok(service.mem_limit, `${name}: a memory ceiling`);
      // A ceiling, not a reservation. One core is the most any of them may
      // take, so a busy database cannot pin the host.
      assert.ok(
        typeof service.cpus === "number" && service.cpus > 0 && service.cpus <= 1,
        `${name}: a cpu ceiling of at most one core`,
      );
      // A fork bomb in any one of them is a host nobody can log in to.
      assert.ok(service.pids_limit, `${name}: a process ceiling`);
    }
  });

  it("adds back only what the database's entrypoint needs", () => {
    const added = Object.fromEntries(
      services.filter(([, service]) => service.cap_add).map(([name, s]) => [name, s.cap_add]),
    );
    assert.deepEqual(added, {
      db: ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"],
    });
  });

  // Free exactly once, at initdb. A cluster created without them can only be
  // fixed by stopping it and running `pg_checksums --enable`.
  it("initialises the database with page checksums", () => {
    assert.match(
      String(production.services.db.environment.POSTGRES_INITDB_ARGS),
      /--data-checksums/,
      "db: a corrupt page must raise, not be handed back as data",
    );
  });

  // Only at start-up, so an omission here cannot be repaired by a query later.
  // The development stack preloads it too (docker-compose.dev.yml); the two
  // drifting apart is how production ends up unable to answer the one question
  // a slow evening asks.
  it("keeps the database on the one volume, where the image refuses another major's files", () => {
    // PostgreSQL's image keeps each major's cluster under `/var/lib/postgresql`
    // (`<major>/docker`) and exits when it finds another major's files in that
    // mount instead of creating an empty cluster. A deploy over the previous
    // major's volume therefore stops at `db`, and `migrate`, `app` and
    // `worker` never start. A volume of another name would be empty: the
    // image would initialise it, `migrate` would build the schema, and the
    // application would serve books with nothing in them.
    assert.deepEqual(production.services.db.volumes, ["mtm_pgdata:/var/lib/postgresql"]);
    assert.deepEqual(development.services.db.volumes, ["pgdata:/var/lib/postgresql"]);
    for (const name of ["migrate", "backup"]) {
      assert.equal(
        production.services[name].depends_on.db.condition,
        "service_healthy",
        `${name} waits for a database that answers`,
      );
    }
    for (const name of ["app", "worker"]) {
      assert.equal(
        production.services[name].depends_on.migrate.condition,
        "service_completed_successfully",
        `${name} waits for the migration`,
      );
    }
  });

  it("dumps and restores with the client of the server's major, in both stacks", () => {
    // pg_dump refuses a server newer than itself, and a restore reads the dump
    // with the same tools.
    const major = /^postgres:(\d+)\./.exec(production.services.db.image)?.[1];
    assert.ok(major, production.services.db.image);
    assert.equal(development.services.db.image, production.services.db.image);
    const clients = [...dockerfile.matchAll(/\bpostgresql(\d+)-client\b/g)].map(([, v]) => v);
    assert.deepEqual(clients, [major], "the backup image's PostgreSQL client");
  });

  it("preloads pg_stat_statements, in both stacks", () => {
    for (const [file, compose] of [
      ["docker-compose.yml", production],
      ["docker-compose.dev.yml", development],
    ]) {
      const command = (compose.services.db.command ?? []).join(" ");
      assert.match(
        command,
        /shared_preload_libraries=pg_stat_statements/,
        `${file}: db must preload pg_stat_statements`,
      );
    }
  });

  // Everything but the database and the object store, which are the two that
  // exist to hold state. `migrate` included: it deploys migrations and grants
  // roles, and its own comment says nothing changes at run.
  it("runs every stateless service on a read-only root", () => {
    const stateful = ["db", "storage"];
    for (const [name, service] of services) {
      if (stateful.includes(name)) continue;
      assert.equal(service.read_only, true, `${name}: read_only`);
      assert.ok(service.tmpfs?.includes("/tmp"), `${name}: /tmp tmpfs`);
    }
  });

  // Next's own image/fetch cache path; prerender bodies are kept out of disk
  // by `isrFlushToDisk: false` (apps/web/next.config.ts).
  it("gives the app a tmpfs for Next's cache directory", () => {
    assert.ok(
      production.services.app.tmpfs?.includes("/app/apps/web/.next/cache"),
      "app: .next/cache tmpfs",
    );
  });

  // The app and the worker used to read the whole `.env` (`env_file`), which
  // carries the schema owner's password and the backup role's; eight names were
  // then blanked again in their `environment:`, and the images refused to start
  // if one was ever non-empty. Now the list is explicit and short, so the
  // credential is not in the container at all — there is nothing to blank.
  it("hands the app and the worker no `.env` and no other service's credential", () => {
    for (const name of ["app", "worker"]) {
      const service = production.services[name];
      assert.equal(service.env_file, undefined, `${name}: must not read a whole env file`);
      const environment = service.environment;
      for (const secret of FOREIGN_SECRETS) {
        assert.ok(!(secret in environment), `${name}: ${secret} must not be given to it`);
      }
      for (const key of Object.keys(environment)) {
        assert.ok(
          !FOREIGN_SECRET_PREFIXES.some((prefix) => key.startsWith(prefix)),
          `${name}: ${key} belongs to another service`,
        );
      }
      assert.doesNotMatch(
        String(environment.DATABASE_URL),
        /POSTGRES_PASSWORD\}/,
        `${name}: DATABASE_URL must not carry the owner's password`,
      );
    }
  });

  // `/privacy` tells a reader how long erased data can remain in the backups.
  // The figure is the backup service's own setting, handed to the application
  // by the same expression: two defaults would let the notice and the pruning
  // disagree.
  it("gives the application the backup retention the backup service prunes by", () => {
    const retention = production.services.backup.environment.BACKUP_RETENTION_DAYS;
    assert.match(String(retention), /^\$\{BACKUP_RETENTION_DAYS:-\d+\}$/);
    assert.equal(production.services.app.environment.BACKUP_RETENTION_DAYS, retention);
    assert.equal(
      String(retention),
      `\${BACKUP_RETENTION_DAYS:-${DEFAULT_BACKUP_RETENTION_DAYS}}`,
      "the default of production-env.ts is the one compose falls back to",
    );
    assert.match(
      readFileSync(join(root, "docker/backup-entrypoint.sh"), "utf8"),
      new RegExp(`^BACKUP_RETENTION_DAYS=.*:-${DEFAULT_BACKUP_RETENTION_DAYS}\\}\\}$`, "m"),
      "and the one the backup script falls back to",
    );
  });

  // The off-site credentials, and nothing else, arrive in a file — and an
  // optional one, so a clean checkout (CI's, or a server's before the
  // production bootstrap) renders this file without one.
  it("reads a file only where the off-site backup credentials live", () => {
    for (const [name, service] of services) {
      if (name === "backup" || name === "restore") {
        assert.deepEqual(service.env_file, [{ path: "./backup.env", required: false }], name);
      } else {
        assert.equal(service.env_file, undefined, `${name}: no env_file`);
      }
    }
  });

  it("dumps as the backup role and restores as the owner, in a service `up` never starts", () => {
    assert.equal(production.services.backup.environment.PGUSER, "mtm_backup");
    assert.match(production.services.backup.environment.PGPASSWORD, /POSTGRES_BACKUP_PASSWORD/);
    assert.deepEqual(production.services.restore.profiles, ["restore"]);
    assert.equal(production.services.restore.environment.PGUSER, "mtm");
    assert.match(production.services.migrate.environment.DATABASE_BACKUP_URL, /mtm_backup/);
  });

  // RustFS 1.0 cannot mint the user. When the operator's store can, the
  // nightly service reads with that principal and restore keeps the root key,
  // because putting objects back is a write.
  it("lets the nightly backup use a second object-store principal, and restore the root key", () => {
    const nightly = production.services.backup.environment;
    assert.match(nightly.STORAGE_ACCESS_KEY, /STORAGE_BACKUP_ACCESS_KEY/);
    assert.match(nightly.STORAGE_SECRET_KEY, /STORAGE_BACKUP_SECRET_KEY/);
    assert.match(nightly.STORAGE_ACCESS_KEY, /STORAGE_ACCESS_KEY/);
    const restore = production.services.restore.environment;
    assert.match(restore.STORAGE_ACCESS_KEY, /\$\{STORAGE_ACCESS_KEY:/);
    assert.doesNotMatch(restore.STORAGE_ACCESS_KEY, /STORAGE_BACKUP_ACCESS_KEY/);
    assert.match(restore.STORAGE_SECRET_KEY, /\$\{STORAGE_SECRET_KEY:/);
    for (const name of ["app", "worker"]) {
      const environment = production.services[name].environment;
      assert.equal(environment.STORAGE_BACKUP_ACCESS_KEY, undefined, name);
      assert.equal(environment.STORAGE_BACKUP_SECRET_KEY, undefined, name);
    }
  });

  it("pins every third-party image by tag and digest", () => {
    for (const [name, service] of services) {
      if (service.image) assert.match(service.image, PINNED, `${name}: ${service.image}`);
    }
  });

  it("publishes nothing, and holds neither a proxy nor the Docker socket", () => {
    for (const [name, service] of services) {
      assert.equal(service.ports, undefined, `${name}: no published port`);
      assert.doesNotMatch(JSON.stringify(service.volumes ?? []), /docker\.sock/, name);
    }
    assert.equal(production.services.proxy, undefined, "the edge is the host's, not a service");
    // The books, the photographs, and the backup's last-success note the
    // console reads.
    assert.deepEqual(Object.keys(production.volumes).sort(), [
      "mtm_backup_status",
      "mtm_objects",
      "mtm_pgdata",
    ]);
  });

  it("lets the edge reach the app and the object store, and nothing else", () => {
    assert.equal(production.networks.edge.external, true);
    assert.match(production.networks.edge.name, /^\$\{EDGE_NETWORK:\?/, "EDGE_NETWORK is required");

    const joined = services.filter(([, service]) => service.networks).map(([name]) => name);
    assert.deepEqual(
      joined.sort(),
      ["app", "storage"],
      "every other service is on `default` alone",
    );
    const labelled = services.filter(([, service]) => service.labels).map(([name]) => name);
    assert.deepEqual(labelled.sort(), ["app", "storage"]);

    for (const name of ["app", "storage"]) {
      const { networks, labels } = production.services[name];
      assert.deepEqual(networks, ["default", "edge"], `${name}: both networks, by name`);
      assert.equal(labels["traefik.enable"], "true", `${name}: asks to be routed to`);
      assert.equal(
        labels["traefik.docker.network"],
        "${EDGE_NETWORK}",
        `${name}: the edge must be told which of the two networks to dial`,
      );
    }
  });

  it("serves the application on its own name, with HSTS and compression", () => {
    const { labels } = production.services.app;
    assert.deepEqual(routersOf("app"), ["mtm-app"]);
    assert.match(
      labels["traefik.http.routers.mtm-app.rule"],
      /^Host\(`\$\{APP_DOMAIN:\?[^}]+\}`\)$/,
    );
    assert.equal(
      labels["traefik.http.routers.mtm-app.middlewares"],
      "mtm-app-headers,mtm-app-inflight,mtm-app-body,mtm-compress",
    );
    assert.equal(labels["traefik.http.services.mtm-app.loadbalancer.server.port"], "3000");
    assert.equal(labels["traefik.http.middlewares.mtm-compress.compress"], "true");
  });

  // The entrypoint gives a whole request fifteen minutes to arrive and one
  // entrypoint holds :443, so the application inherits a window it has no use
  // for. Both halves of the answer are here: how many requests may be held at
  // once, and how large each may be.
  it("caps what the application host holds in flight and how large a body may be", () => {
    const { labels } = production.services.app;
    assert.equal(labels["traefik.http.middlewares.mtm-app-inflight.inFlightReq.amount"], "200");
    assert.equal(
      labels["traefik.http.middlewares.mtm-app-inflight.inFlightReq.sourceCriterion.requestHost"],
      "true",
      "keyed on the host: the fleet shares one mobile NAT",
    );
    assert.equal(
      labels["traefik.http.middlewares.mtm-app-body.buffering.maxRequestBodyBytes"],
      String(4 * 1024 * 1024),
    );
    assert.equal(
      labels["traefik.http.middlewares.mtm-app-body.buffering.memRequestBodyBytes"],
      String(256 * 1024),
    );
  });

  // The rule that matters most on the files host is an absence: a third router
  // is a door, whatever it is called. The operator's edge rehearsal proves the
  // 404 against a real Traefik; this refuses the edit that would remove it.
  it("gives the object store two routers, and no third", () => {
    assert.deepEqual(routersOf("storage").sort(), ["mtm-files-object", "mtm-files-preflight"]);
  });

  it("lets through only the signed object requests the application mints", () => {
    const { labels } = production.services.storage;
    const object = labels["traefik.http.routers.mtm-files-object.rule"];
    const preflight = labels["traefik.http.routers.mtm-files-preflight.rule"];
    const key =
      "PathRegexp(`^/${STORAGE_BUCKET}/([0-9a-fA-F-]{36}/)?[0-9]{4}-[0-9]{2}/[0-9]{4}-[0-9]{2}-[0-9]{2}/" +
      "[0-9a-fA-F-]{36}\\.[A-Za-z0-9]{2,5}$$`)";
    for (const [name, rule] of [
      ["object", object],
      ["preflight", preflight],
    ]) {
      assert.match(
        rule,
        /^Host\(`\$\{FILES_DOMAIN(:\?[^}]+)?\}`\) && /,
        `${name}: bound to the files host`,
      );
      assert.ok(rule.includes(key), `${name}: the object key shape, anchored at both ends`);
    }
    assert.ok(
      object.includes("QueryRegexp(`X-Amz-Signature`, `.+`)"),
      "an object request carries a signature the application minted",
    );
    assert.match(object, /Method\(`GET`\) \|\| Method\(`HEAD`\) \|\| Method\(`PUT`\)/);
    assert.match(preflight, /Method\(`OPTIONS`\)/);
    assert.equal(
      labels["traefik.http.routers.mtm-files-object.middlewares"],
      "mtm-files-headers,mtm-files-body",
    );
    assert.equal(
      labels["traefik.http.routers.mtm-files-preflight.middlewares"],
      "mtm-files-headers",
    );
  });

  it("sandboxes what the files host serves and caps what it accepts", () => {
    const { labels } = production.services.storage;
    const files = "traefik.http.middlewares.mtm-files-headers.headers";
    assert.equal(labels[`${files}.contentTypeNosniff`], "true");
    assert.equal(labels[`${files}.referrerPolicy`], "no-referrer");
    assert.match(labels[`${files}.contentSecurityPolicy`], /^sandbox; default-src 'none';/);
    assert.equal(
      labels["traefik.http.middlewares.mtm-files-body.buffering.maxRequestBodyBytes"],
      String(20 * 1024 * 1024),
    );
    for (const [service, middleware] of [
      ["app", "mtm-app-headers"],
      ["storage", "mtm-files-headers"],
    ]) {
      const headers = `traefik.http.middlewares.${middleware}.headers`;
      const set = production.services[service].labels;
      assert.equal(set[`${headers}.stsSeconds`], "63072000", `${service}: HSTS`);
      assert.equal(set[`${headers}.stsIncludeSubdomains`], "true", `${service}: HSTS subdomains`);
      assert.equal(set[`${headers}.customresponseheaders.Server`], "", `${service}: no Server`);
    }
  });

  it("puts every router behind TLS, on the entrypoint and the resolver the edge names", () => {
    for (const service of ["app", "storage"]) {
      const { labels } = production.services[service];
      for (const router of routersOf(service)) {
        const prefix = `traefik.http.routers.${router}`;
        assert.equal(labels[`${prefix}.tls`], "true", `${router}: TLS`);
        assert.equal(labels[`${prefix}.entrypoints`], "${EDGE_ENTRYPOINT:-websecure}", router);
        // One dash: an edge that loads its certificates from files sets it empty.
        assert.equal(
          labels[`${prefix}.tls.certresolver`],
          "${EDGE_CERT_RESOLVER-letsencrypt}",
          router,
        );
      }
    }
  });
});

describe("docker-compose.dev.yml", () => {
  it("publishes the database and the object store on the loopback only", () => {
    for (const [name, service] of Object.entries(development.services)) {
      for (const port of service.ports ?? []) {
        assert.match(String(port), /^127\.0\.0\.1:/, `${name}: ${port}`);
      }
    }
  });

  it("does not let any origin call the storage console", () => {
    const origins = development.services.storage.environment.RUSTFS_CONSOLE_CORS_ALLOWED_ORIGINS;
    assert.doesNotMatch(origins, /\*/);
  });
});
