import { prisma, type Prisma } from "@mtm/database";
import { type AuditAction, type Role } from "@mtm/domain";
import type { Actor } from "../shared/actor";
import { type Page } from "../shared/page";
import { assertActiveManager } from "../identity/authorization";
import type { ConnectionKind } from "../identity/connections";
import { UNKNOWN_ACCOUNT } from "./access";
import { type ActivityScope, auditWhere } from "./activity-scope";
import type { AuditEntityType } from "./columns";
import type { HistoryActor } from "./history";

/**
 * The manager's journal of acts: every audit event, and every successful
 * connection, newest first.
 *
 * Distinct from a fiche's own trail (`listEntityHistory`), which keeps the
 * changes, and from one account's connections (`listConnectionHistory`).
 * First money postings stay on the cash book. This list is who did what,
 * from where: a change, a screen opened, a file taken, a sign-in, a refusal.
 */

export type ActivityEvent =
  | {
      readonly id: string;
      readonly occurredAt: Date;
      readonly actor: HistoryActor | null;
      readonly kind: "audit";
      readonly action: AuditAction;
      readonly entityType: AuditEntityType;
      readonly entityId: string;
      readonly lineageId: string | null;
      readonly motorcycleId: string | null;
      readonly driverId: string | null;
      readonly actorRole: Role | null;
      readonly ipAddress: string | null;
      readonly userAgent: string | null;
      /** A books export's dataset, when the act is one. */
      readonly exportDataset: string | null;
      /** The path a VIEW stored, when the act is one. */
      readonly viewPath: string | null;
      /** Why a sign-in or unlock was refused, when the act is one. */
      readonly refusalResult: string | null;
      /**
       * The account the act names, when it names one that is not the actor's:
       * whose password was reset, whose sign-in was refused.
       */
      readonly account: HistoryActor | null;
    }
  | {
      readonly id: string;
      readonly occurredAt: Date;
      readonly actor: HistoryActor | null;
      readonly kind: "connection";
      readonly connectionKind: ConnectionKind;
      readonly accountId: string;
      readonly actorRole: Role | null;
      readonly ipAddress: string | null;
      readonly userAgent: string | null;
    };

export interface ActivityFilter extends Page {
  readonly scope?: ActivityScope;
  /** Who acted, whose account was connected, or whose account was named. */
  readonly personId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Bound = { readonly occurredAt: Date; readonly id: string };

function activityId(stream: "audit" | "connection", id: string): string {
  return `${stream === "audit" ? "a" : "c"}:${id}`;
}

function parseActivityId(
  value: string,
): { readonly stream: "audit" | "connection"; readonly id: string } | null {
  if (value.startsWith("a:") && UUID.test(value.slice(2))) {
    return { stream: "audit", id: value.slice(2) };
  }
  if (value.startsWith("c:") && UUID.test(value.slice(2))) {
    return { stream: "connection", id: value.slice(2) };
  }
  return null;
}

/** A snapshot's text field, when it holds one that is not empty. */
function textField(after: Prisma.JsonValue | null, key: string): string | null {
  if (after === null || typeof after !== "object" || Array.isArray(after)) return null;
  const value = after[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** A snapshot's id field, when it holds an id. */
function stringField(after: Prisma.JsonValue | null, key: string): string | null {
  const value = textField(after, key);
  return value !== null && UUID.test(value) ? value : null;
}

function olderThan(bound: Bound): Prisma.AuditEventWhereInput {
  return {
    AND: [
      { occurredAt: { lte: bound.occurredAt } },
      {
        OR: [
          { occurredAt: { lt: bound.occurredAt } },
          { AND: [{ occurredAt: bound.occurredAt }, { id: { lt: bound.id } }] },
        ],
      },
    ],
  };
}

function notOlderThan(bound: Bound): Prisma.AuditEventWhereInput {
  return {
    AND: [
      { occurredAt: { gte: bound.occurredAt } },
      {
        OR: [
          { occurredAt: { gt: bound.occurredAt } },
          { AND: [{ occurredAt: bound.occurredAt }, { id: { gte: bound.id } }] },
        ],
      },
    ],
  };
}

function asConnectionWhere(where: Prisma.AuditEventWhereInput): Prisma.ConnectionEventWhereInput {
  return where as Prisma.ConnectionEventWhereInput;
}

async function boundOf(cursor: string): Promise<Bound | null> {
  const parsed = parseActivityId(cursor);
  if (!parsed) return null;
  if (parsed.stream === "audit") {
    return prisma.auditEvent.findUnique({
      where: { id: parsed.id },
      select: { occurredAt: true, id: true },
    });
  }
  return prisma.connectionEvent.findUnique({
    where: { id: parsed.id },
    select: { occurredAt: true, id: true },
  });
}

function toAuditView(
  accounts: ReadonlyMap<string, HistoryActor>,
  row: {
    readonly id: string;
    readonly occurredAt: Date;
    readonly action: string;
    readonly entityType: string;
    readonly entityId: string;
    readonly lineageId: string | null;
    readonly actorRole: string | null;
    readonly ipAddress: string | null;
    readonly userAgent: string | null;
    readonly after: Prisma.JsonValue | null;
    readonly actor: HistoryActor | null;
  },
): ActivityEvent {
  return {
    id: activityId("audit", row.id),
    occurredAt: row.occurredAt,
    actor: row.actor,
    kind: "audit",
    action: row.action as AuditAction,
    entityType: row.entityType as AuditEntityType,
    entityId: row.entityId,
    lineageId: row.lineageId,
    motorcycleId: stringField(row.after, "motorcycleId"),
    driverId: stringField(row.after, "driverId"),
    actorRole: row.actorRole as Role | null,
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
    exportDataset: row.action === "EXPORT" ? textField(row.after, "dataset") : null,
    viewPath: row.action === "VIEW" ? textField(row.after, "path") : null,
    refusalResult:
      row.action === "SIGN_IN_FAILED" || row.action === "UNLOCK_FAILED"
        ? textField(row.after, "result")
        : null,
    account:
      row.entityType === "User" && row.entityId !== row.actor?.id
        ? (accounts.get(row.entityId) ?? null)
        : null,
  };
}

/**
 * The accounts a page's acts name besides their actor's, read once for the
 * page: a refused sign-in has no actor, and names the account it was for.
 */
async function accountsNamed(
  rows: readonly {
    readonly entityType: string;
    readonly entityId: string;
    readonly actor: HistoryActor | null;
  }[],
): Promise<ReadonlyMap<string, HistoryActor>> {
  const ids = new Set(
    rows
      .filter((row) => row.entityType === "User" && row.entityId !== row.actor?.id)
      .map((row) => row.entityId)
      .filter((id) => id !== UNKNOWN_ACCOUNT && UUID.test(id)),
  );
  if (ids.size === 0) return new Map();
  const users = await prisma.user.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, name: true },
  });
  return new Map(users.map((user) => [user.id, user]));
}

function rowId(event: ActivityEvent): string {
  return event.id.slice(2);
}

function toConnectionView(row: {
  readonly id: string;
  readonly occurredAt: Date;
  readonly kind: string;
  readonly userId: string;
  readonly actorRole: string | null;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly user: HistoryActor;
}): ActivityEvent {
  return {
    id: activityId("connection", row.id),
    occurredAt: row.occurredAt,
    actor: row.user,
    kind: "connection",
    connectionKind: row.kind as ConnectionKind,
    accountId: row.userId,
    actorRole: row.actorRole as Role | null,
    ipAddress: row.ipAddress,
    userAgent: row.userAgent,
  };
}

function newerFirst(left: ActivityEvent, right: ActivityEvent): number {
  const byTime = right.occurredAt.getTime() - left.occurredAt.getTime();
  if (byTime !== 0) return byTime;
  const rightId = rowId(right);
  const leftId = rowId(left);
  return rightId < leftId ? -1 : rightId > leftId ? 1 : 0;
}

/**
 * One page of the activity journal.
 *
 * Newest first. `cursor` starts after that row; `through` is the oldest row
 * already shown, and the page runs from the newest down to it.
 *
 * `through` is read backwards from its row, as `cursorPage` reads every other
 * list: past `limit` rows it is the newest that are left off, so what comes
 * back is one unbroken run ending on that row, which the next page continues.
 */
export async function listActivity(actor: Actor, filter: ActivityFilter): Promise<ActivityEvent[]> {
  await assertActiveManager(prisma, actor);

  const scope = filter.scope ?? "all";
  let bound: Prisma.AuditEventWhereInput | undefined;
  let direction: "asc" | "desc" = "desc";
  if (filter.through) {
    const located = await boundOf(filter.through);
    if (!located) return [];
    bound = notOlderThan(located);
    direction = "asc";
  } else if (filter.cursor) {
    const located = await boundOf(filter.cursor);
    if (!located) return [];
    bound = olderThan(located);
  }

  const orderBy = [{ occurredAt: direction }, { id: direction }];
  const take = filter.limit;
  const selectAudit = {
    id: true,
    occurredAt: true,
    action: true,
    entityType: true,
    entityId: true,
    lineageId: true,
    actorRole: true,
    ipAddress: true,
    userAgent: true,
    after: true,
    actor: { select: { id: true, name: true } },
  } satisfies Prisma.AuditEventSelect;

  // Two streams, each on its own index, neither waiting for the other.
  const [audits, connections] = await Promise.all([
    prisma.auditEvent.findMany({
      where: auditWhere(scope, filter.personId, bound),
      orderBy,
      take,
      select: selectAudit,
    }),
    scope === "books" || scope === "fleet"
      ? []
      : prisma.connectionEvent.findMany({
          where: {
            AND: [
              filter.personId ? { userId: filter.personId } : {},
              bound ? asConnectionWhere(bound) : {},
            ],
          },
          orderBy,
          take,
          select: {
            id: true,
            occurredAt: true,
            kind: true,
            userId: true,
            actorRole: true,
            ipAddress: true,
            userAgent: true,
            user: { select: { id: true, name: true } },
          },
        }),
  ]);

  const accounts = await accountsNamed(audits);
  const merged: ActivityEvent[] = [
    ...audits.map((row) => toAuditView(accounts, row)),
    ...connections.map(toConnectionView),
  ].sort(newerFirst);

  // Each stream gave its `take` rows nearest the bound, so the page is the
  // `take` nearest of the two together: the last of them read backwards, the
  // first read forwards.
  return direction === "asc"
    ? merged.slice(Math.max(0, merged.length - take))
    : merged.slice(0, take);
}
