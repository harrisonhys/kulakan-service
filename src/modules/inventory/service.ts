import { randomUUID } from "node:crypto";
import type { Database } from "bun:sqlite";
import { all, get, run } from "../../infra/db";
import { AppError } from "../../shared/errors";
import { MAX_QTY_MILLI, fromMilli, stockMilli } from "../../shared/money";
import { iso } from "../../shared/time";

export type ProductRow = {
  id: string;
  store_id: string;
  nama_produk: string;
  jenis_barang: "kemasan" | "curah";
  satuan: string;
  harga_jual: number;
  harga_modal: number;
  stok: number;
  batas_stok_menipis: number;
  barcode: string | null;
  is_favorit: number;
  is_aktif: number;
  version: number;
  created_at: number;
  updated_at: number;
};

export type MovementRow = {
  id: string;
  store_id: string;
  product_id: string;
  transaction_id: string | null;
  tipe: "masuk" | "keluar";
  sumber: string;
  jumlah: number;
  stok_sebelum: number;
  stok_sesudah: number;
  tanggal: string;
  alasan_sumber: string;
  catatan: string | null;
  created_at: number;
  no_transaksi?: string | null;
};

export const round3 = (n: number) => Math.round(n * 1000) / 1000;

export const productOut = (p: ProductRow) => ({
  id: p.id,
  nama_produk: p.nama_produk,
  jenis_barang: p.jenis_barang,
  satuan: p.satuan,
  harga_jual: p.harga_jual,
  harga_modal: p.harga_modal,
  stok: round3(p.stok),
  batas_stok_menipis: round3(p.batas_stok_menipis),
  barcode: p.barcode,
  is_favorit: p.is_favorit === 1,
  is_aktif: p.is_aktif === 1,
  status_stok: stockMilli(p.stok) <= stockMilli(p.batas_stok_menipis) ? "menipis" : "cukup",
  version: p.version,
  created_at: iso(p.created_at),
  updated_at: iso(p.updated_at),
});

export const movementOut = (m: MovementRow) => ({
  id: m.id,
  product_id: m.product_id,
  tipe: m.tipe,
  sumber: m.sumber,
  jumlah: round3(m.jumlah),
  stok_sebelum: round3(m.stok_sebelum),
  stok_sesudah: round3(m.stok_sesudah),
  tanggal: m.tanggal,
  alasan_sumber: m.alasan_sumber,
  catatan: m.catatan,
  no_transaksi: m.no_transaksi ?? null,
  created_at: iso(m.created_at),
});

export const findProduct = (db: Database, storeId: string, id: string) =>
  get<ProductRow>(db, "SELECT * FROM products WHERE store_id=? AND id=?", storeId, id);

export const recentMovements = (db: Database, storeId: string, productId: string, limit: number) =>
  all<MovementRow>(
    db,
    `SELECT m.*, t.no_transaksi FROM stock_movements m
     LEFT JOIN transactions t ON t.store_id=m.store_id AND t.id=m.transaction_id
     WHERE m.store_id=? AND m.product_id=? ORDER BY m.created_at DESC, m.rowid DESC LIMIT ?`,
    storeId,
    productId,
    limit,
  );

/**
 * The only place stock changes. Must run inside a write transaction.
 * Computes in milli-units and uses a guarded UPDATE; never allows negative stock.
 */
export function applyMovement(
  db: Database,
  p: {
    storeId: string;
    product: ProductRow;
    tipe: "masuk" | "keluar";
    sumber: "stok_awal" | "manual" | "penjualan";
    qtyMilli: number;
    tanggal: string;
    alasan: string;
    catatan: string | null;
    transactionId: string | null;
    now: number;
    field?: string;
  },
): MovementRow {
  const cur = get<{ stok: number }>(db, "SELECT stok FROM products WHERE store_id=? AND id=?", p.storeId, p.product.id);
  if (!cur) throw new AppError(404, "NOT_FOUND", "Produk tidak ditemukan.");
  const before = stockMilli(cur.stok);
  const after = p.tipe === "masuk" ? before + p.qtyMilli : before - p.qtyMilli;
  if (after < 0)
    throw new AppError(409, "STOCK_INSUFFICIENT", `Stok ${p.product.nama_produk} tidak cukup.`, [
      { field: p.field ?? "jumlah", available: fromMilli(before) },
    ]);
  if (after > MAX_QTY_MILLI)
    throw new AppError(400, "VALIDATION_ERROR", "Stok melebihi batas 1.000.000.", [{ field: p.field ?? "jumlah" }]);
  const changes = run(
    db,
    "UPDATE products SET stok=?, updated_at=? WHERE store_id=? AND id=? AND CAST(ROUND(stok*1000) AS INTEGER)=?",
    after / 1000,
    p.now,
    p.storeId,
    p.product.id,
    before,
  );
  if (changes !== 1) throw new AppError(409, "STOCK_INSUFFICIENT", "Stok berubah. Coba lagi.");
  const id = randomUUID();
  run(
    db,
    `INSERT INTO stock_movements (id, store_id, product_id, transaction_id, tipe, sumber, jumlah, stok_sebelum, stok_sesudah, tanggal, alasan_sumber, catatan, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    id,
    p.storeId,
    p.product.id,
    p.transactionId,
    p.tipe,
    p.sumber,
    fromMilli(p.qtyMilli),
    fromMilli(before),
    fromMilli(after),
    p.tanggal,
    p.alasan,
    p.catatan,
    p.now,
  );
  return get<MovementRow>(db, "SELECT * FROM stock_movements WHERE id=?", id)!;
}
