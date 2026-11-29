import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { AppError } from "../shared/errors";
import type { AuthUser } from "../infra/auth";
import type { Logger } from "../shared/logger";
import type { Deps } from "../shared/deps";
import { get, run } from "../infra/db";
import { toSec } from "../shared/time";

export type StoreRow = {
  id: string;
  user_id: string;
  nama_pemilik: string;
  no_hp: string;
  nama_toko: string;
  alamat: string;
  timezone: string;
  version: number;
  data_revision: number;
  created_at: number;
  updated_at: number;
};

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      authUser?: AuthUser;
      appUser?: { id: string };
      store?: StoreRow;
    }
  }
}

export function requestId(req: Request, res: Response, next: NextFunction) {
  req.requestId = randomUUID();
  res.setHeader("X-Request-ID", req.requestId);
  next();
}

export function noStore(_req: Request, res: Response, next: NextFunction) {
  res.setHeader("Cache-Control", "no-store");
  next();
}

export function requireAuth(deps: Deps) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const header = req.header("authorization") ?? "";
      const m = /^Bearer\s+(\S+)$/i.exec(header);
      if (!m) throw new AppError(401, "UNAUTHENTICATED", "Autentikasi diperlukan.");
      req.authUser = await deps.auth.verify(m[1]!, req.requestId);
      const issuer = deps.config.AUTH_ISSUER_ID;
      run(
        deps.db,
        "INSERT INTO app_users (id, auth_issuer, auth_user_id, created_at) VALUES (?,?,?,?) ON CONFLICT(auth_issuer, auth_user_id) DO NOTHING",
        crypto.randomUUID(),
        issuer,
        req.authUser.id,
        toSec(deps.now()),
      );
      req.appUser = get<{ id: string }>(
        deps.db,
        "SELECT id FROM app_users WHERE auth_issuer=? AND auth_user_id=?",
        issuer,
        req.authUser.id,
      )!;
      next();
    } catch (e) {
      next(e);
    }
  };
}

/** Resolves the caller's store from the server-side user mapping (never from the payload). */
export function requireStore(deps: Deps) {
  return (req: Request, _res: Response, next: NextFunction) => {
    const store = get<StoreRow>(deps.db, "SELECT * FROM stores WHERE user_id=?", req.appUser!.id);
    if (!store) return next(new AppError(409, "STORE_SETUP_REQUIRED", "Lengkapi informasi toko terlebih dahulu."));
    req.store = store;
    next();
  };
}

/** Rejects bodies that are not JSON (415) before the JSON parser runs. */
export function requireJson(req: Request, _res: Response, next: NextFunction) {
  const hasBody = Number(req.header("content-length") ?? 0) > 0 || req.header("transfer-encoding");
  if (hasBody && !req.is("application/json"))
    return next(new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Content-Type harus application/json."));
  next();
}

export function notFound(_req: Request, _res: Response, next: NextFunction) {
  next(new AppError(404, "NOT_FOUND", "Endpoint tidak ditemukan."));
}

export function errorHandler(log: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    let app: AppError;
    if (err instanceof AppError) app = err;
    else if ((err as { type?: string })?.type === "entity.too.large")
      app = new AppError(413, "PAYLOAD_TOO_LARGE", "Ukuran body melebihi batas.");
    else if ((err as { type?: string })?.type?.startsWith("entity.parse"))
      app = new AppError(400, "VALIDATION_ERROR", "Body JSON tidak valid.");
    else {
      log.error("unhandled_error", { request_id: req.requestId, message: (err as Error)?.message });
      app = new AppError(500, "INTERNAL_ERROR", "Terjadi kesalahan pada server.");
    }
    if (app.headers) for (const [k, v] of Object.entries(app.headers)) res.setHeader(k, v);
    res.status(app.status).json({
      error: { code: app.code, message: app.message, ...(app.details ? { details: app.details } : {}) },
      request_id: req.requestId,
    });
  };
}
