import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { migrate, openDatabase } from "../src/infra/db";
import { AppError } from "../src/shared/errors";

const silent = { debug() {}, info() {}, warn() {}, error() {} };

export function setup(extraEnv: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "kulakan-"));
  const config = loadConfig({
    AUTH_BASE_URL: "http://auth.test",
    AUTH_ISSUER_ID: "test-issuer",
    NODE_ENV: "test",
    BACKUP_DIR: join(dir, "backups"),
    BACKUP_SIGNING_KEY: "k".repeat(40),
    BACKUP_KEY_ID: "test-key",
    ...extraEnv,
  });
  const db = openDatabase(join(dir, "k.sqlite"));
  migrate(db);
  // 2026-11-28T02:41:00Z = 09:41 WIB
  const clock = { ms: Date.parse("2026-11-28T02:41:00Z") };
  const revoked = new Set<string>();
  const app = createApp({
    config,
    db,
    log: silent,
    now: () => clock.ms,
    auth: {
      verify: async (t) => {
        const m = /^tok-(\w+)$/.exec(t);
        if (!m || revoked.has(t)) throw new AppError(401, "UNAUTHENTICATED", "x");
        return { id: `auth-${m[1]}`, email: `${m[1]}@example.com`, name: m[1]! };
      },
      ping: async () => true,
    },
  });
  const server = app.listen(0);
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/v1`;

  async function call(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(url + path, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: (text ? JSON.parse(text) : null) as any };
  }
  const user = (name: string) => {
    const tok = `tok-${name}`;
    return {
      get: (p: string) => call(tok, "GET", p),
      post: (p: string, b?: unknown, key: string | null = randomUUID()) =>
        call(tok, "POST", p, b ?? {}, key ? { "Idempotency-Key": key } : {}),
      put: (p: string, b: unknown) => call(tok, "PUT", p, b),
      patch: (p: string, b: unknown) => call(tok, "PATCH", p, b),
    };
  };
  const onboard = async (name: string) => {
    const u = user(name);
    const r = await u.put("/stores/me", { nama_pemilik: "Mariana", no_hp: "085710386548", nama_toko: `Toko ${name}`, alamat: "Jl. Melati 1" });
    if (r.status !== 201) throw new Error("onboarding failed " + JSON.stringify(r.body));
    return u;
  };
  const product = async (u: ReturnType<typeof user>, over: Record<string, unknown> = {}) => {
    const r = await u.post("/products", {
      nama_produk: "Beras medium",
      jenis_barang: "curah",
      harga_jual: 14000,
      harga_modal: 11000,
      satuan: "kg",
      stok_awal: 20,
      batas_stok_menipis: 5,
      ...over,
    });
    if (r.status !== 201) throw new Error("product failed " + JSON.stringify(r.body));
    return r.body.data;
  };
  return { db, config, dir, clock, server, url, call, user, onboard, product, revoked, close: () => server.close() };
}
