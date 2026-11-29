import { createHash, randomUUID } from "node:crypto";
import type { Request, Response } from "express";
import { get, run } from "../infra/db";
import { AppError } from "./errors";
import type { Deps } from "./deps";
import { toSec } from "./time";

export type Idem = { key: string; routeKey: string; hash: string };
export type MutResult<T> = {
  status: number;
  data: T;
  resourceId?: string | null;
  meta?: Record<string, unknown>;
};

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object")
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  return JSON.stringify(v) ?? "null";
}

/** Reads and validates the Idempotency-Key header and builds the payload hash. */
export function idemFor(req: Request, routeKey: string, body: unknown): Idem {
  const key = req.header("idempotency-key")?.trim();
  if (!key || !/^[A-Za-z0-9_-]{8,128}$/.test(key))
    throw new AppError(400, "VALIDATION_ERROR", "Header Idempotency-Key wajib (8-128 karakter A-Z a-z 0-9 - _).", [
      { field: "Idempotency-Key" },
    ]);
  const hash = createHash("sha256")
    .update(`${req.method} ${req.baseUrl}${req.path}\n${stable(body ?? null)}`)
    .digest("hex");
  return { key, routeKey, hash };
}

export function audit(
  deps: Deps,
  p: { storeId: string | null; actor: string; action: string; resourceId?: string | null; requestId: string; meta?: unknown },
) {
  run(
    deps.db,
    "INSERT INTO audit_events (id, store_id, actor_user_id, action, resource_id, request_id, metadata_json, created_at) VALUES (?,?,?,?,?,?,?,?)",
    randomUUID(),
    p.storeId,
    p.actor,
    p.action,
    p.resourceId ?? null,
    p.requestId,
    JSON.stringify(p.meta ?? {}),
    toSec(deps.now()),
  );
}

/**
 * Runs a business mutation in one BEGIN IMMEDIATE transaction:
 * idempotency check -> exec -> data_revision bump -> audit -> idempotency record.
 * `exec` MUST be synchronous (bun:sqlite transactions do not span awaits).
 */
export function mutate<T>(
  deps: Deps,
  req: Request,
  o: { action: string; idem?: Idem; bump?: boolean; exec: (nowSec: number) => MutResult<T> },
): { status: number; data: T; replayed: boolean } {
  const store = req.store!;
  return deps.db
    .transaction(() => {
      if (o.idem) {
        const row = get<{ request_hash: string; http_status: number; response_json: string }>(
          deps.db,
          "SELECT request_hash, http_status, response_json FROM idempotency_records WHERE store_id=? AND route_key=? AND key=?",
          store.id,
          o.idem.routeKey,
          o.idem.key,
        );
        if (row) {
          if (row.http_status === 0)
            throw new AppError(409, "IDEMPOTENCY_KEY_RETIRED", "Key lama sudah tidak berlaku. Gunakan key baru.");
          if (row.request_hash !== o.idem.hash)
            throw new AppError(409, "IDEMPOTENCY_CONFLICT", "Idempotency-Key dipakai dengan isi request berbeda.");
          return { status: row.http_status, data: JSON.parse(row.response_json) as T, replayed: true };
        }
      }
      const now = toSec(deps.now());
      const res = o.exec(now);
      if (o.bump !== false) run(deps.db, "UPDATE stores SET data_revision = data_revision + 1 WHERE id=?", store.id);
      audit(deps, {
        storeId: store.id,
        actor: req.appUser!.id,
        action: o.action,
        resourceId: res.resourceId,
        requestId: req.requestId,
        meta: res.meta,
      });
      if (o.idem)
        run(
          deps.db,
          "INSERT INTO idempotency_records (store_id, route_key, key, request_hash, http_status, response_json, created_at) VALUES (?,?,?,?,?,?,?)",
          store.id,
          o.idem.routeKey,
          o.idem.key,
          o.idem.hash,
          res.status,
          JSON.stringify(res.data),
          now,
        );
      return { status: res.status, data: res.data, replayed: false };
    })
    .immediate();
}

export function send(
  req: Request,
  res: Response,
  status: number,
  data: unknown,
  extra: { replayed?: boolean; meta?: unknown; summary?: unknown } = {},
) {
  if (extra.replayed) res.setHeader("Idempotency-Replayed", "true");
  res.status(status).json({
    data,
    ...(extra.meta ? { meta: extra.meta } : {}),
    ...(extra.summary ? { summary: extra.summary } : {}),
    request_id: req.requestId,
  });
}

export function sendMutation(req: Request, res: Response, r: { status: number; data: unknown; replayed: boolean }) {
  send(req, res, r.status, r.data, { replayed: r.replayed });
}
