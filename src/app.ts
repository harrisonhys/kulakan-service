import express from "express";
import { resolve } from "node:path";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import type { Database } from "bun:sqlite";
import type { Config } from "./config";
import type { AuthClient } from "./infra/auth";
import { dbReady } from "./infra/db";
import { errorHandler, noStore, notFound, requestId, requireAuth, requireJson, requireStore } from "./middleware";
import type { Deps } from "./shared/deps";
import { profileRouter } from "./modules/profile/profile.routes";
import { productsRouter, stockRouter } from "./modules/products/products.routes";
import { customersRouter } from "./modules/customers/customers.routes";
import { debtsRouter } from "./modules/debts/debts.routes";
import { salesRouter } from "./modules/sales/sales.routes";
import { backupsRouter } from "./modules/backups/backups.routes";
import { reportsRouter } from "./modules/reports/reports.routes";
import type { Logger } from "./shared/logger";
import { AppError } from "./shared/errors";
import { docsRoutes } from "./modules/docs/docs.routes";

export function createApp(input: { config: Config; db: Database; auth: AuthClient; log: Logger; now?: () => number }) {
  const deps: Deps = { ...input, now: input.now ?? Date.now };
  const { config, db, auth, log } = deps;
  const app = express();
  app.disable("x-powered-by");
  if (config.TRUST_PROXY) app.set("trust proxy", /^\d+$/.test(config.TRUST_PROXY) ? Number(config.TRUST_PROXY) : config.TRUST_PROXY);

  app.use(requestId);
  app.use(helmet({ contentSecurityPolicy: { directives: {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "https://accounts.google.com"],
    styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://accounts.google.com"],
    fontSrc: ["'self'", "https://fonts.gstatic.com"],
    frameSrc: ["https://accounts.google.com"],
    connectSrc: ["'self'", "https://accounts.google.com"],
  } }, crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" } }));
  app.use((req, res, next) => {
    const start = performance.now();
    res.on("finish", () =>
      log.info("request", {
        request_id: req.requestId,
        method: req.method,
        route: req.route?.path ?? req.path,
        status: res.statusCode,
        duration_ms: Math.round(performance.now() - start),
      }),
    );
    next();
  });

  // Browser login exchanges the Google credential with the existing auth service.
  app.get("/web/config", noStore, (_req, res) => res.json({ googleClientId: config.GOOGLE_WEB_CLIENT_ID ?? null }));
  app.post("/web/auth/google", noStore, rateLimit({ windowMs: 60_000, limit: config.PRE_AUTH_IP_LIMIT_PER_MINUTE }), express.json({ limit: "16kb" }), async (req, res) => {
    if (typeof req.body?.id_token !== "string" || !req.body.id_token || req.body.id_token.length > 12000) {
      res.status(400).json({ error: { message: "Kredensial Google tidak valid." } });
      return;
    }
    try {
      const response = await fetch(`${new URL(config.AUTH_BASE_URL).origin}/api/v1/auth/google`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id_token: req.body.id_token, device_name: "Kulakan Web" }),
        redirect: "error", signal: AbortSignal.timeout(config.AUTH_TIMEOUT_MS),
      });
      if (!response.ok) { res.status(response.status >= 500 ? 503 : response.status).json({ error: { message: "Login gagal. Silakan coba lagi." } }); return; }
      const body = await response.json() as { data?: { tokens?: { access_token?: unknown } } };
      if (typeof body.data?.tokens?.access_token !== "string") throw new Error("Invalid auth response");
      // Keep refresh tokens out of the browser; a new Google login starts a new session.
      res.json({ data: { tokens: { access_token: body.data.tokens.access_token } } });
    } catch { res.status(503).json({ error: { message: "Layanan autentikasi belum tersedia." } }); }
  });
  app.use("/web", express.static(resolve(process.cwd(), "public"), { index: false }));
  app.get("/", (_req, res) => res.sendFile(resolve(process.cwd(), "public/index.html")));

  // Health endpoints: public, unthrottled, no config leakage.
  let authCache = { at: 0, ok: false };
  app.get("/health/live", (req, res) => {
    res.json({ data: { status: "ok" }, request_id: req.requestId });
  });
  app.get("/health/ready", async (req, res) => {
    if (Date.now() - authCache.at > 10_000) authCache = { at: Date.now(), ok: await auth.ping() };
    const ok = dbReady(db);
    res.status(ok ? 200 : 503).json({
      data: { status: ok ? "ok" : "unavailable", database: ok, auth: authCache.ok },
      request_id: req.requestId,
    });
  });

  // Dokumentasi publik, tanpa auth.
  app.use("/docs", docsRoutes());

  const api = express.Router();
  api.use(noStore);
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: config.PRE_AUTH_IP_LIMIT_PER_MINUTE,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      handler: (_req, _res, next) => next(new AppError(429, "RATE_LIMITED", "Terlalu banyak request.")),
    }),
  );
  api.use(requireJson);
  api.use(express.json({ limit: `${config.BODY_LIMIT_KIB}kb` }));
  api.use(requireAuth(deps));
  api.use(
    rateLimit({
      windowMs: 60_000,
      limit: config.BUSINESS_RATE_LIMIT_PER_MINUTE,
      keyGenerator: (req) => `u:${req.appUser?.id ?? "anon"}`,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      validate: false,
      handler: (_req, res, next) => {
        res.setHeader("Retry-After", "60");
        next(new AppError(429, "RATE_LIMITED", "Terlalu banyak request."));
      },
    }),
  );
  api.use(profileRouter(deps));
  api.use(requireStore(deps));
  api.use(productsRouter(deps));
  api.use(stockRouter(deps));
  api.use(customersRouter(deps));
  api.use(debtsRouter(deps));
  api.use(salesRouter(deps));
  api.use(reportsRouter(deps));
  api.use(backupsRouter(deps));
  app.use("/api/v1", api);

  app.use(notFound);
  app.use(errorHandler(log));
  return app;
}
