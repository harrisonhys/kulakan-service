import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { migrations } from "./migrations";

export function openDatabase(path: string): Database {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true, strict: true });
  db.exec("PRAGMA foreign_keys = ON");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA synchronous = FULL");
  return db;
}

export function migrate(db: Database): number[] {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const applied = new Set(
    db.query<{ version: number }, []>("SELECT version FROM schema_migrations").all().map((r) => r.version),
  );
  const done: number[] = [];
  for (const m of [...migrations].sort((a, b) => a.version - b.version)) {
    if (applied.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.query("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
        m.version,
        Math.floor(Date.now() / 1000),
      );
    }).immediate();
    done.push(m.version);
  }
  return done;
}

export function dbReady(db: Database): boolean {
  try {
    db.query("SELECT 1").get();
    return true;
  } catch {
    return false;
  }
}

export type Param = string | number | null;

export function all<T>(db: Database, sql: string, ...params: Param[]): T[] {
  return db.query(sql).all(...params) as T[];
}
export function get<T>(db: Database, sql: string, ...params: Param[]): T | null {
  return (db.query(sql).get(...params) as T | null) ?? null;
}
export function run(db: Database, sql: string, ...params: Param[]): number {
  return db.query(sql).run(...params).changes;
}
/** Consistent snapshot for list + summary reads. */
export function readTx<T>(db: Database, fn: () => T): T {
  return db.transaction(fn)();
}
