import { createApp } from "./app";
import { loadConfig } from "./config";
import { createAuthClient } from "./infra/auth";
import { migrate, openDatabase } from "./infra/db";
import { createLogger } from "./shared/logger";
import { expireUserBackups, operationalBackup, reconcile } from "./modules/backups/ops";

const VERSION = "0.1.0";

async function serve() {
  const config = loadConfig();
  const log = createLogger(config.LOG_LEVEL);
  const db = openDatabase(config.DATABASE_PATH);
  const applied = migrate(db);
  if (applied.length) log.info("migrated", { versions: applied });
  const auth = createAuthClient(config.AUTH_BASE_URL, config.AUTH_TIMEOUT_MS);
  const app = createApp({ config, db, auth, log });

  const server = app.listen(config.PORT, config.HOST, () =>
    log.info("listening", { host: config.HOST, port: config.PORT }),
  );
  const shutdown = (signal: string) => {
    log.info("shutdown", { signal });
    server.close(() => {
      db.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

async function main() {
  const cmd = process.argv[2] ?? "serve";
  switch (cmd) {
    case "serve":
      return serve();
    case "migrate": {
      const config = loadConfig();
      const db = openDatabase(config.DATABASE_PATH);
      console.log("applied:", migrate(db));
      db.close();
      return;
    }
    case "backup": {
      // Operational snapshot (VACUUM INTO) + retention of per-store backups. Run from cron, not from requests.
      const config = loadConfig();
      const file = operationalBackup(config);
      const db = openDatabase(config.DATABASE_PATH);
      const expired = expireUserBackups(db, config, Math.floor(Date.now() / 1000));
      db.close();
      console.log(JSON.stringify({ event: "backup_done", file, expired_user_backups: expired }));
      return;
    }
    case "reconcile": {
      const config = loadConfig();
      const db = openDatabase(config.DATABASE_PATH);
      const bad = reconcile(db);
      db.close();
      console.log(JSON.stringify({ event: "reconcile_done", violations: bad }));
      process.exit(bad.length ? 3 : 0);
    }
    case "healthcheck": {
      const port = process.env.PORT ?? "3001";
      const res = await fetch(`http://127.0.0.1:${port}/health/live`).catch(() => null);
      process.exit(res?.ok ? 0 : 1);
    }
    case "version":
      console.log(VERSION);
      return;
    default:
      console.error(`Unknown command: ${cmd}. Use serve|migrate|backup|reconcile|healthcheck|version`);
      process.exit(2);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
