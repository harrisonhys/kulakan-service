import { afterAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setup } from "./helpers";

const t = setup();
afterAll(() => t.close());

const sale = (u: ReturnType<typeof t.user>, productId: string, key = randomUUID()) =>
  u.post("/transactions", { metode_bayar: "tunai", uang_diterima: 100000, items: [{ product_id: productId, jumlah: 1 }] }, key);

describe("backup and restore", () => {
  test("backup, preview, commit restores snapshot and retires newer keys", async () => {
    const u = await t.onboard("bk");
    const other = await t.onboard("bkother");
    const p = await t.product(u, { stok_awal: 10 });
    await sale(u, p.id);

    const b = await u.post("/backup");
    expect(b.status).toBe(201);
    const dl = await fetch(`${t.url}/backup/${b.body.data.id}/download`, { headers: { Authorization: "Bearer tok-bk" } });
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-disposition")).toContain("attachment");
    const text = await dl.text();
    expect(text).not.toContain("tok-bk");
    expect(JSON.parse(text).manifest.signature).toBeString();
    expect((await other.get(`/backup/${b.body.data.id}/download`)).status).toBe(404);
    expect((await u.get("/backup")).body.data.latest.id).toBe(b.body.data.id);

    // activity after the backup
    const lateKey = randomUUID();
    const late = await sale(u, p.id, lateKey);
    expect((await u.get(`/products/${p.id}`)).body.data.stok).toBe(8);

    const preview = await u.post("/restore", { backup_id: b.body.data.id, dry_run: true }, null);
    expect(preview.status).toBe(200);
    expect(preview.body.data.summary.saat_ini.transactions).toBe(2);
    expect(preview.body.data.summary.setelah_restore.transactions).toBe(1);
    const commit = {
      backup_id: b.body.data.id,
      dry_run: false,
      restore_request_id: preview.body.data.restore_request_id,
      confirmation_token: preview.body.data.confirmation_token,
      expected_revision: preview.body.data.expected_revision,
      confirm: true,
    };

    // a transaction after the preview makes it stale
    await sale(u, p.id);
    expect((await u.post("/restore", commit)).body.error.code).toBe("RESTORE_STALE_PREVIEW");
    expect((await u.get(`/products/${p.id}`)).body.data.stok).toBe(7);

    const p2 = await u.post("/restore", { backup_id: b.body.data.id, dry_run: true }, null);
    const c2 = { ...commit, restore_request_id: p2.body.data.restore_request_id, confirmation_token: p2.body.data.confirmation_token, expected_revision: p2.body.data.expected_revision };
    const key = randomUUID();
    const done = await u.post("/restore", c2, key);
    expect(done.status).toBe(200);
    expect(done.body.data.requires_reload).toBe(true);
    expect((await u.post("/restore", c2, key)).headers.get("idempotency-replayed")).toBe("true");
    expect((await u.get(`/products/${p.id}`)).body.data.stok).toBe(9);
    expect((await u.get("/transactions")).body.meta.total).toBe(1);
    // reusing the token with a new key is rejected
    expect((await u.post("/restore", c2)).body.error.code).toBe("RESTORE_CONFIRMATION_INVALID");
    // retrying a discarded checkout cannot resurrect it
    expect((await sale(u, p.id, lateKey)).body.error.code).toBe("IDEMPOTENCY_KEY_RETIRED");
    expect(late.status).toBe(201);
    // counters never reuse numbers
    const next = await sale(u, p.id);
    expect(next.body.data.no_transaksi).toMatch(/-004$/);
    // other store untouched
    expect((await other.get("/products")).body.data).toHaveLength(0);
  });

  test("tampered file is rejected before any change", async () => {
    const u = await t.onboard("tamper");
    const p = await t.product(u);
    const b = await u.post("/backup");
    const row = t.db.query("SELECT file_key FROM backups WHERE id=?").get(b.body.data.id) as { file_key: string };
    const path = join(t.config.BACKUP_DIR!, row.file_key);
    writeFileSync(path, readFileSync(path, "utf8").replace('"harga_jual":14000', '"harga_jual":1'));
    const r = await u.post("/restore", { backup_id: b.body.data.id, dry_run: true }, null);
    expect(r.body.error.code).toBe("BACKUP_INVALID");
    expect((await u.get(`/products/${p.id}`)).body.data.harga_jual).toBe(14000);
  });

  test("cannot restore another store's backup", async () => {
    const a = await t.onboard("bkA");
    const b = await t.onboard("bkB");
    const made = await a.post("/backup");
    expect((await b.post("/restore", { backup_id: made.body.data.id, dry_run: true }, null)).status).toBe(404);
  });
});

describe("operational CLI helpers", () => {
  test("VACUUM INTO snapshot passes checks and reconcile is clean", async () => {
    const { operationalBackup, reconcile } = await import("../src/modules/backups/ops");
    const u = await t.onboard("ops");
    await t.product(u);
    const cfg = { ...t.config, DATABASE_PATH: join(t.dir, "k.sqlite") };
    const file = operationalBackup(cfg);
    expect(file.endsWith(".sqlite")).toBe(true);
    expect(reconcile(t.db)).toEqual([]);
  });
});
