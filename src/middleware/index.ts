import type { NextFunction, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { AppError } from "../shared/errors";
import type { AuthClient, AuthUser } from "../infra/auth";
import type { Logger } from "../shared/logger";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      authUser?: AuthUser;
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

export function requireAuth(auth: AuthClient) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      const header = req.header("authorization") ?? "";
      const m = /^Bearer\s+(\S+)$/i.exec(header);
      if (!m) throw new AppError(401, "UNAUTHENTICATED", "Autentikasi diperlukan.");
      req.authUser = await auth.verify(m[1]!, req.requestId);
      next();
    } catch (e) {
      next(e);
    }
  };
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
