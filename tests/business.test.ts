import { afterAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { setup } from "./helpers";

const t = setup();
afterAll(() => t.close());

describe("identity and onboarding", () => {
  test("GET /me before store: needs_onboarding, one app_user", async () => {
    const u = t.user("lama");
    const a = await u.get("/me");
    await u.get("/me");
    expect(a.status).toBe(200);
    expect(a.body.data.needs_onboarding).toBe(true);
    expect(a.body.data.store).toBeNull();
    expect(t.db.query("SELECT COUNT(*) n FROM app_users WHERE auth_user_id='auth-lama'").get()).toEqual({ n: 1 });
  });

  test("business endpoints need store; onboarding then version conflict", async () => {
    const u = t.user("baru");
    expect((await u.get("/products")).body.error.code).toBe("STORE_SETUP_REQUIRED");
    const c = await u.put("/stores/me", { nama_pemilik: "A", no_hp: "081234567890", nama_toko: "T", alamat: "X" });
    expect(c.status).toBe(201);
    expect(c.body.data.no_hp).toBe("+6281234567890");
    const dup = await u.put("/stores/me", { nama_pemilik: "A", no_hp: "081234567890", nama_toko: "T", alamat: "X" });
    expect(dup.body.error.code).toBe("VERSION_CONFLICT");
    const up = await u.put("/stores/me", { nama_pemilik: "A", no_hp: "081234567890", nama_toko: "T2", alamat: "X", version: 1 });
    expect(up.status).toBe(200);
    expect(up.body.data.version).toBe(2);
    const stale = await u.put("/stores/me", { nama_pemilik: "A", no_hp: "081234567890", nama_toko: "T3", alamat: "X", version: 1 });
    expect(stale.body.error.code).toBe("VERSION_CONFLICT");
  });

  test("revoked token is rejected on next request", async () => {
    const u = t.user("revoke");
    expect((await u.get("/me")).status).toBe(200);
    t.revoked.add("tok-revoke");
    expect((await u.get("/me")).status).toBe(401);
  });

  test("unknown fields and wrong content type", async () => {
    const u = await t.onboard("strict");
    const r = await u.put("/stores/me", { nama_pemilik: "A", no_hp: "081234567890", nama_toko: "T", alamat: "X", store_id: "x", version: 1 });
    expect(r.status).toBe(400);
    const res = await fetch(t.url + "/stores/me", {
      method: "PUT",
      headers: { Authorization: "Bearer tok-strict", "Content-Type": "text/plain" },
      body: "hi",
    });
    expect(res.status).toBe(415);
  });
});

describe("products and stock", () => {
  test("create with initial stock, barcode rules, quantity precision", async () => {
    const u = await t.onboard("prod");
    const p = await t.product(u, { barcode: "0012345" });
    expect(p.stok).toBe(20);
    const detail = await u.get(`/products/${p.id}`);
    expect(detail.body.data.movement_terakhir).toHaveLength(1);
    expect(detail.body.data.movement_terakhir[0].sumber).toBe("stok_awal");
    const dup = await u.post("/products", { nama_produk: "X", jenis_barang: "kemasan", harga_jual: 1, harga_modal: 1, satuan: "pcs", barcode: "0012345" });
    expect(dup.body.error.code).toBe("BARCODE_DUPLICATE");
    expect((await u.get("/products/barcode/0012345")).body.data.id).toBe(p.id);
    const frac = await u.post("/products", { nama_produk: "Mie", jenis_barang: "kemasan", harga_jual: 3000, harga_modal: 2000, satuan: "pcs", stok_awal: 0.5 });
    expect(frac.status).toBe(400);
    const prec = await u.post("/products", { nama_produk: "Gula", jenis_barang: "curah", harga_jual: 3000, harga_modal: 2000, satuan: "kg", stok_awal: 1.0001 });
    expect(prec.status).toBe(400);
    const other = await t.onboard("prod2");
    expect((await other.post("/products", { nama_produk: "Y", jenis_barang: "kemasan", harga_jual: 1, harga_modal: 1, satuan: "pcs", barcode: "0012345" })).status).toBe(201);
  });

  test("update needs version, cannot change stock, unit lock", async () => {
    const u = await t.onboard("upd");
    const p = await t.product(u);
    const full = { nama_produk: "Beras", jenis_barang: "curah", harga_jual: 15000, harga_modal: 11000, satuan: "kg", batas_stok_menipis: 5, barcode: null, is_favorit: true };
    expect((await u.put(`/products/${p.id}`, { ...full, stok: 99, version: 1 })).status).toBe(400);
    const ok = await u.put(`/products/${p.id}`, { ...full, version: 1 });
    expect(ok.body.data.version).toBe(2);
    expect((await u.put(`/products/${p.id}`, { ...full, version: 1 })).body.error.code).toBe("VERSION_CONFLICT");
    const locked = await u.put(`/products/${p.id}`, { ...full, satuan: "gram", version: 2 });
    expect(locked.body.error.code).toBe("PRODUCT_UNIT_LOCKED");
  });

  test("manual stock movement, idempotent replay, insufficient stock", async () => {
    const u = await t.onboard("mov");
    const p = await t.product(u);
    const key = randomUUID();
    const body = { product_id: p.id, tipe: "masuk", jumlah: 10, alasan_sumber: "Beli" };
    const a = await u.post("/stock-movements", body, key);
    const b = await u.post("/stock-movements", body, key);
    expect(a.status).toBe(201);
    expect(b.headers.get("idempotency-replayed")).toBe("true");
    expect(b.body.data.id).toBe(a.body.data.id);
    expect((await u.get(`/products/${p.id}`)).body.data.stok).toBe(30);
    expect((await u.post("/stock-movements", { ...body, jumlah: 11 }, key)).body.error.code).toBe("IDEMPOTENCY_CONFLICT");
    const out = await u.post("/stock-movements", { ...body, tipe: "keluar", jumlah: 31 });
    expect(out.body.error.code).toBe("STOCK_INSUFFICIENT");
    expect((await u.get("/stock-movements?product_id=" + p.id)).body.meta.total).toBe(2);
  });
});

describe("checkout", () => {
  test("cash sale: totals, change, stock, half-up rounding", async () => {
    const u = await t.onboard("cash");
    const beras = await t.product(u);
    const gula = await t.product(u, { nama_produk: "Gula", jenis_barang: "kemasan", harga_jual: 15000, harga_modal: 12000, satuan: "kg", stok_awal: 5 });
    const r = await u.post("/transactions", {
      metode_bayar: "tunai",
      uang_diterima: 50000,
      items: [{ product_id: beras.id, jumlah: 2 }, { product_id: gula.id, jumlah: 1 }],
      expected_total: 43000,
    });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ total: 43000, kembalian: 7000, status: "lunas", debt: null });
    expect(r.body.data.no_transaksi).toMatch(/^TRX-.+-20261128-001$/);
    expect((await u.get(`/products/${beras.id}`)).body.data.stok).toBe(18);
    const hist = await u.get("/transactions");
    expect(hist.body.summary).toMatchObject({ jumlah_transaksi: 1, penjualan: 43000, utang_baru: 0 });
    // 0.125 kg x 14000 = 1750 ; 0.5 x 3333 = 1667 (half-up)
    const odd = await t.product(u, { nama_produk: "Odd", harga_jual: 3333, harga_modal: 1, stok_awal: 5 });
    const r2 = await u.post("/transactions", { metode_bayar: "tunai", uang_diterima: 5000, items: [{ product_id: odd.id, jumlah: 0.5 }, { product_id: beras.id, jumlah: 0.125 }] });
    expect(r2.body.data.items.map((i: any) => i.subtotal)).toEqual([1667, 1750]);
  });

  test("validation: underpay, price changed, inactive, duplicate, idempotent replay", async () => {
    const u = await t.onboard("val");
    const p = await t.product(u);
    const item = [{ product_id: p.id, jumlah: 1 }];
    expect((await u.post("/transactions", { metode_bayar: "tunai", uang_diterima: 100, items: item })).status).toBe(400);
    expect((await u.post("/transactions", { metode_bayar: "tunai", uang_diterima: 20000, items: item, expected_total: 1 })).body.error.code).toBe("PRICE_CHANGED");
    expect((await u.post("/transactions", { metode_bayar: "tunai", uang_diterima: 20000, items: [...item, ...item] })).status).toBe(400);
    const key = randomUUID();
    const b = { metode_bayar: "tunai", uang_diterima: 20000, items: item };
    const a1 = await u.post("/transactions", b, key);
    const a2 = await u.post("/transactions", b, key);
    expect(a2.body.data.id).toBe(a1.body.data.id);
    expect((await u.get(`/products/${p.id}`)).body.data.stok).toBe(19);
    await u.patch(`/products/${p.id}/status`, { is_aktif: false, version: 1 });
    expect((await u.post("/transactions", b)).body.error.code).toBe("PRODUCT_INACTIVE");
  });

  test("insufficient stock rolls back everything", async () => {
    const u = await t.onboard("rb");
    const a = await t.product(u, { stok_awal: 10 });
    const b = await t.product(u, { nama_produk: "B", stok_awal: 1 });
    const r = await u.post("/transactions", { metode_bayar: "tunai", uang_diterima: 999999, items: [{ product_id: a.id, jumlah: 3 }, { product_id: b.id, jumlah: 2 }] });
    expect(r.body.error.code).toBe("STOCK_INSUFFICIENT");
    expect((await u.get(`/products/${a.id}`)).body.data.stok).toBe(10);
    expect((await u.get("/transactions")).body.meta.total).toBe(0);
  });

  test("partial debt, installments, overpay, replay, fully paid", async () => {
    const u = await t.onboard("debt");
    const p = await t.product(u);
    const c = (await u.post("/customers", { nama: "Bu Siti", no_hp: "081111111111" })).body.data;
    const today = "2026-11-28";
    expect((await u.post("/transactions", { metode_bayar: "utang", uang_diterima: 0, items: [{ product_id: p.id, jumlah: 1 }] })).status).toBe(400);
    const tx = await u.post("/transactions", { metode_bayar: "utang", customer_id: c.id, uang_diterima: 4000, jatuh_tempo: today, items: [{ product_id: p.id, jumlah: 1 }] });
    expect(tx.status).toBe(201);
    expect(tx.body.data).toMatchObject({ total: 14000, pembayaran_awal: 4000, utang_awal: 10000, status: "belum_lunas" });
    const debt = tx.body.data.debt;
    expect(debt).toMatchObject({ nominal: 14000, sisa: 10000, status: "jatuh_tempo" });
    expect((await u.post(`/debts/${debt.id}/payments`, { nominal: 10001 })).status).toBe(400);
    const key = randomUUID();
    const pay = await u.post(`/debts/${debt.id}/payments`, { nominal: 6000 }, key);
    await u.post(`/debts/${debt.id}/payments`, { nominal: 6000 }, key);
    expect(pay.body.data.debt.sisa).toBe(4000);
    const fin = await u.post(`/debts/${debt.id}/payments`, { nominal: 4000 });
    expect(fin.body.data.debt.status).toBe("lunas");
    expect((await u.post(`/debts/${debt.id}/payments`, { nominal: 1 })).body.error.code).toBe("DEBT_ALREADY_PAID");
    expect((await u.get(`/transactions/${tx.body.data.id}`)).body.data.status).toBe("lunas");
    const cust = await u.get(`/customers/${c.id}`);
    expect(cust.body.data).toMatchObject({ total_sisa_utang: 0, status: "lunas" });
    expect((await u.get(`/debt-payments?customer_id=${c.id}`)).body.meta.total).toBe(3);
  });

  test("manual debt does not touch stock or sales", async () => {
    const u = await t.onboard("man");
    const p = await t.product(u);
    const c = (await u.post("/customers", { nama: "Pak Budi" })).body.data;
    const d = await u.post("/debts", { customer_id: c.id, nominal: 150000, tanggal_belanja: "2026-11-20", jatuh_tempo: "2026-11-29" });
    expect(d.status).toBe(201);
    expect(d.body.data).toMatchObject({ sisa: 150000, status: "belum_lunas", days_until_due: 1 });
    expect((await u.get(`/products/${p.id}`)).body.data.stok).toBe(20);
    expect((await u.get("/reports/daily")).body.data.ringkasan.penjualan).toBe(0);
    expect((await u.post("/debts", { customer_id: c.id, nominal: 1, tanggal_belanja: "2026-12-30", jatuh_tempo: "2026-12-31" })).status).toBe(400);
  });
});

describe("isolation", () => {
  test("other store's resources are 404", async () => {
    const a = await t.onboard("isoA");
    const b = await t.onboard("isoB");
    const p = await t.product(a);
    const c = (await a.post("/customers", { nama: "Z" })).body.data;
    expect((await b.get(`/products/${p.id}`)).status).toBe(404);
    expect((await b.get(`/customers/${c.id}`)).status).toBe(404);
    expect((await b.post("/transactions", { metode_bayar: "tunai", uang_diterima: 1e6, items: [{ product_id: p.id, jumlah: 1 }] })).status).toBe(404);
    expect((await b.get("/products")).body.data).toHaveLength(0);
  });
});

describe("reports", () => {
  test("daily/monthly/trend/dashboard reconcile and are timezone aware", async () => {
    const u = await t.onboard("rep");
    const p = await t.product(u, { stok_awal: 100 });
    const c = (await u.post("/customers", { nama: "Siti" })).body.data;
    await u.post("/transactions", { metode_bayar: "tunai", uang_diterima: 28000, items: [{ product_id: p.id, jumlah: 2 }] });
    const tx = await u.post("/transactions", { metode_bayar: "utang", customer_id: c.id, uang_diterima: 4000, jatuh_tempo: "2026-11-30", items: [{ product_id: p.id, jumlah: 1 }] });
    await u.post(`/debts/${tx.body.data.debt.id}/payments`, { nominal: 2000 });
    const d = (await u.get("/reports/daily")).body.data;
    expect(d.ringkasan).toMatchObject({ penjualan: 42000, modal_barang_terjual: 33000, laba_sederhana: 9000, jumlah_transaksi: 2, tunai_penjualan: 32000, utang_baru: 10000, cicilan_diterima: 2000, total_penerimaan_tunai: 34000 });
    expect(d.ringkasan.penjualan).toBe(d.ringkasan.tunai_penjualan + d.ringkasan.utang_baru);
    const m = (await u.get("/reports/monthly?month=2026-11")).body.data;
    expect(m.daily_breakdown).toHaveLength(30);
    expect(m.piutang).toMatchObject({ saldo_awal: 0, nominal_tercatat: 14000, pembayaran_awal_utang: 4000, cicilan_diterima: 2000, saldo_akhir: 8000, saldo_saat_ini: 8000, jumlah_pelanggan_berutang_akhir: 1 });
    const tr = (await u.get("/reports/sales-trend?days=6")).body.data.points;
    expect(tr).toHaveLength(6);
    expect(tr[5]).toMatchObject({ tanggal: "2026-11-28", penjualan: 42000, jumlah_transaksi: 2 });
    expect(tr[0].penjualan).toBe(0);
    const dash = (await u.get("/dashboard")).body.data;
    expect(dash.transaksi_terakhir).toHaveLength(2);
    expect(dash.ringkasan.penjualan).toBe(42000);
    // 00:30 WIB next day (17:30Z) belongs to Nov 29, not Nov 28
    t.clock.ms = Date.parse("2026-11-28T17:30:00Z");
    await u.post("/transactions", { metode_bayar: "tunai", uang_diterima: 14000, items: [{ product_id: p.id, jumlah: 1 }] });
    expect((await u.get("/reports/daily?date=2026-11-29")).body.data.ringkasan.penjualan).toBe(14000);
    expect((await u.get("/reports/daily?date=2026-11-28")).body.data.ringkasan.penjualan).toBe(42000);
    t.clock.ms = Date.parse("2026-11-28T02:41:00Z");
  });
});

describe("pagination", () => {
  test("totals cover all pages and order is stable", async () => {
    const u = await t.onboard("pg");
    for (let i = 0; i < 5; i++) await t.product(u, { nama_produk: `P${i}`, stok_awal: 0 });
    const p1 = await u.get("/products?limit=2&page=1");
    const p3 = await u.get("/products?limit=2&page=3");
    expect(p1.body.meta).toEqual({ page: 1, limit: 2, total: 5, total_pages: 3 });
    expect(p3.body.data).toHaveLength(1);
    expect(p1.body.summary.total_produk).toBe(5);
    expect((await u.get("/products?limit=101")).status).toBe(400);
  });
});
