/**
 * Refuses private material a commit must never carry.
 *
 * The demo history in the repository is the output of a seeded generator
 * (`packages/services/scripts/demo/generate-history.ts`), not drawn from any
 * fleet's books. Chat exports, phone attachments, dumps, real mailboxes,
 * telephone numbers and transfer references must still never land in a commit.
 * `.gitignore` is a request, not a guarantee: `git add -f`, an editor that
 * writes where it likes, or a tool that never reads `.gitignore` all walk
 * straight past it.
 *
 * So this runs before every commit and looks for the *shape* of private data
 * rather than for any particular person. There is deliberately no list of real
 * names here: a denylist of the very names we are keeping out of the history
 * would be the one place they are written down. No real mailbox is let through
 * either, the maintainer's included: the project is reached through GitHub
 * (`SUPPORT.md`), so there is none to publish.
 *
 * Give it paths to check those; give it none and it sweeps every tracked file.
 *
 * Pure helpers are exported so `scripts/no-private-data.test.mjs` can pin the
 * rules without shelling out.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { resolveTool } from "./lib/resolve-tool.mjs";
import { runMain } from "./lib/run-main.mjs";

/**
 * Binaries this repository may carry: the application's icons. Everything
 * else with a binary extension is a photograph, a scan, a spreadsheet or an
 * archive — none of which the content scan can read. Repo-relative paths:
 * `main` calls `refusedPath` with the path relative to the checkout root.
 */
const TRACKED_BINARIES = new Set([
  "apps/web/public/apple-icon.png",
  "apps/web/public/icons/badge-96.png",
  "apps/web/public/icons/icon-192.png",
  "apps/web/public/icons/icon-512.png",
  "apps/web/public/icons/maskable-512.png",
]);

/** Icons the content scan cannot read but git may hold. */
export function isAllowedBinary(path) {
  return TRACKED_BINARIES.has(path);
}

/**
 * Files whose name alone says "export of something private".
 *
 * Returns why the path is refused, or null when it is fine.
 */
export function refusedPath(path) {
  const normalised = path.replaceAll("\\", "/");
  const name = basename(normalised);

  if (name === ".env.example") return null;
  if (name === ".env" || name.startsWith(".env.") || name === "backup.env") {
    return "an environment file — real credentials, kept outside the repository";
  }
  if (/\.age$/i.test(name)) {
    return "an encrypted backup — cipher-text is still a copy of the books";
  }
  if (name === "_chat.txt" || name === "chat.txt") {
    return "a chat export — real people, real conversations";
  }
  if (/^\d+-(AUDIO|PTT|VIDEO|PHOTO|STICKER|DOCUMENT)-\d{4}-\d{2}-\d{2}/.test(name)) {
    return "a message attachment exported from a phone";
  }
  // Directory names that mean "raw books / exports", not a documented layout.
  if (/(^|\/)([\w.-]+-private|private-data)(\/|$)/i.test(normalised)) {
    return "a private data directory — chat exports and raw books stay out of git";
  }
  if (/(^|\/)(chat-export|whatsapp-export|wa-export)(\/|$)/i.test(normalised)) {
    return "a messaging export directory";
  }
  // Migrations are schema history; every other `.sql` / dump is presumed data.
  if (/\.(sql|dump|backup)$/i.test(name) && !normalised.includes("/prisma/migrations/")) {
    return "a database dump — production rows do not belong in git";
  }
  // A file the content scan below cannot read at all: the scan gives up on a
  // NUL byte, so a photographed receipt, a scanned identity card, a spreadsheet
  // of the books or a zipped export would walk straight through it.
  if (
    /\.(png|jpe?g|gif|bmp|tiff?|webp|avif|heic|heif|pdf|xlsx?|xlsm|docx?|pptx?|ods|odt|zip|rar|7z|mp3|m4a|ogg|opus|mp4|mov|3gp)$/i.test(
      name,
    ) &&
    !isAllowedBinary(normalised)
  ) {
    return "a binary the checker cannot read — photographs, scans and spreadsheets stay out of git";
  }
  return null;
}

/**
 * Addresses that exist to be examples and belong to nobody.
 *
 * `example.*` and `.test` / `.invalid` / `.localhost` are reserved by RFC 2606
 * and RFC 6761 precisely so documentation can use them; `.local` is mDNS and
 * never routes to a real mailbox. Everything else is somebody's inbox.
 */
export const PLACEHOLDER_DOMAINS = new Set([
  "localhost",
  "example.com",
  "example.org",
  "example.net",
  "users.noreply.github.com",
]);
export const PLACEHOLDER_TLDS = new Set(["example", "invalid", "local", "localhost", "test"]);

const ADDRESS = /[A-Za-z0-9._%+-]+@(?:localhost|(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/g;

/**
 * A telephone line, however it is spelled: international (`+` and a country
 * code) or the national trunk `0` a manager actually types, with spaces, dots
 * or hyphens wherever a human put them. The lookbehind refuses a digit run that
 * is part of a longer token, which is what keeps a decimal (`0.0638541728`), a
 * date range (`2026-09-07-2026-09-11`) and a hash out of it.
 */
const PHONE = /(?<![A-Za-z0-9+.,-])(?:\+[1-9]|0[1-9])(?:[ .-]?\d){6,14}(?!\d)/g;

/**
 * Mobile-money / bank transfer reference shapes that show up in chat exports.
 * Deliberately broad on the prefix, narrow on the digit run.
 */
const TRANSFER_REFERENCE = /\b(?:ref(?:erence)?|txn|transaction|om|momo|airtel)[:\s#-]*\d{8,}\b/gi;

/** The identity that decrypts every backup (`age-keygen` output). */
const AGE_SECRET_KEY = /AGE-SECRET-KEY-1[0-9A-Z]{58}/g;
/**
 * A merge conflict left in a file. `=======` alone is not matched: it is also a
 * setext heading underline and a plausible line of a fixture.
 */
const CONFLICT_MARKER = /^(?:<{7}|>{7}|\|{7})(?: |$)/;

export function isPlaceholderAddress(address) {
  const domain = address.slice(address.lastIndexOf("@") + 1).toLowerCase();
  if (PLACEHOLDER_DOMAINS.has(domain)) return true;
  return PLACEHOLDER_TLDS.has(domain.slice(domain.lastIndexOf(".") + 1));
}

/** Machine-written and full of `package@version`, which is not an address. */
const GENERATED = new Set(["pnpm-lock.yaml", "package-lock.json", "yarn.lock"]);

export function looksBinary(buffer) {
  return buffer.subarray(0, 8192).includes(0);
}

/** The same number with its separators taken out, so one rule judges every spelling. */
function normalisePhone(number) {
  return number.replaceAll(/[ .-]/g, "");
}

/** Whether a number is a documented example rather than a real line. */
export function isPlaceholderPhone(number) {
  // North-American 555 exchange, in international form, and a national
  // 0555… block used in fixtures — never a real country-coded line.
  const digits = normalisePhone(number);
  return /^\+1?555\d{7}$/.test(digits) || /^0555\d{5,6}$/.test(digits);
}

/** Real addresses, phones and transfer refs in a file. */
export function refusedContent(path, buffer) {
  // A source file is judged by its extension, not by its bytes: `truncate.ts`
  // and the storage tests hold a literal NUL — a cache-key separator, a PNG
  // magic number — and the binary short-circuit was exempting them from the
  // address and telephone scan altogether.
  const isSource =
    /\.(ts|tsx|js|jsx|mjs|cjs|json|md|mdc|yml|yaml|css|sql|sh|txt|env|example)$/i.test(
      basename(path),
    );
  if (GENERATED.has(basename(path)) || (!isSource && looksBinary(buffer))) return [];

  const text = buffer.toString("utf8");
  const found = [];

  text.split("\n").forEach((line, index) => {
    for (const [address] of line.matchAll(ADDRESS)) {
      if (!isPlaceholderAddress(address)) {
        found.push({ line: index + 1, detail: `${address} is a real address, not a placeholder` });
      }
    }
    for (const [number] of line.matchAll(PHONE)) {
      if (isPlaceholderPhone(number)) continue;
      found.push({ line: index + 1, detail: `${number} looks like a real telephone number` });
    }
    for (const [reference] of line.matchAll(TRANSFER_REFERENCE)) {
      found.push({ line: index + 1, detail: `transfer reference: ${reference}` });
    }
    if (AGE_SECRET_KEY.test(line)) {
      found.push({ line: index + 1, detail: "an age secret key — it decrypts every backup" });
    }
    AGE_SECRET_KEY.lastIndex = 0;
    if (CONFLICT_MARKER.test(line)) {
      found.push({ line: index + 1, detail: "a merge conflict marker" });
    }
  });

  return found;
}

/** Counter-examples in the checker’s own unit test must not fail the sweep. */
function skipContentScan(path) {
  return path.replaceAll("\\", "/").endsWith("scripts/no-private-data.test.mjs");
}

/**
 * Every refusal for a list of repository-relative paths: the path itself, then
 * its content. `readFile` reads one of those paths; a file that cannot be read
 * (deleted in the commit being checked) has no content to refuse.
 */
export function collectComplaints(paths, readFile = readFileSync) {
  const complaints = [];

  for (const shown of paths) {
    const why = refusedPath(shown);
    if (why) {
      complaints.push(`${shown}: ${why}`);
      continue;
    }

    if (skipContentScan(shown)) continue;

    let buffer;
    try {
      buffer = readFile(shown);
    } catch {
      continue;
    }

    for (const { line, detail } of refusedContent(shown, buffer)) {
      complaints.push(`${shown}:${line}: ${detail}`);
    }
  }

  return complaints;
}

function filesToCheck(argv, repoRoot) {
  if (argv.length > 0) {
    return argv.map((path) => resolve(repoRoot, path));
  }
  return execFileSync(resolveTool("git"), ["ls-files", "-z"], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split("\0")
    .filter(Boolean)
    .map((path) => resolve(repoRoot, path));
}

function main(args) {
  const repoRoot = execFileSync(resolveTool("git"), ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
  }).trim();

  const shown = filesToCheck(args, repoRoot).map((abs) => relative(repoRoot, abs) || abs);
  const complaints = collectComplaints(shown, (path) => readFileSync(resolve(repoRoot, path)));
  if (complaints.length === 0) return 0;

  console.error("Private data refused:\n");
  for (const complaint of complaints) console.error(`  ${complaint}`);
  console.error(
    [
      "",
      "Chat exports, dumps and raw books stay out of the repository.",
      "Addresses in committed source must use a reserved domain: example.com,",
      "or any name under .local, .test, .invalid. No real mailbox is committed,",
      "the maintainer's included: the project is reached through GitHub (SUPPORT.md).",
      "Telephone numbers and transfer references stay out of the repository.",
      "",
    ].join("\n"),
  );
  return 1;
}

await runMain(import.meta.url, main);
