import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { all, get, readTx, run } from "../../infra/db";
import type { Deps } from "../../shared/deps";
import { AppError } from "../../shared/errors";
import { qtyMilli } from "../../shared/money";
import { idemFor, mutate, send, sendMutation } from "../../shared/mutation";
import { localDate, toSec } from "../../shared/time";
import { likeLiteral, meta, pageQuery, paginate, parse, q100, rupiah, text, uuid } from "../../shared/validate";
import {
  type ProductRow,
  applyMovement,
  findProduct,
  movementOut,
  productOut,
  recentMovements,
} from "../inventory/service";

const barcodeSchema = z
  .string()
  .trim()
  .max(64)
  .regex(/^[A-Za-z0-9\-_.]*$/, "Barcode hanya boleh huruf, angka, '-', '_' atau '.'")
  .nullable()
  .optional()
  .transform((v) => (v ? v : null));

const base = {
  nama_produk: text(1, 150),
  jenis_barang: z.enum(["kemasan", "curah"]),
  harga_jual: rupiah(),
  harga_modal: rupiah(),
  satuan: text(1, 20),
  batas_stok_menipis: z.number().default(0),
  barcode: barcodeSchema,
  is_favorit: z.boolean().default(false),
};
const createBody = z.strictObject({ ...base, stok_awal: z.number().default(0) });
const updateBody = z.strictObject({ ...base, version: z.number().int().min(1) });
const statusBody = z.strictObject({ is_aktif: z.boolean(), version: z.number().int().min(1) });

const listQuery = z.strictObject({
  q: q100,
  filter: z.enum(["semua", "favorit", "curah", "menipis"]).default("semua"),
  is_aktif: z.enum(["true", "false", "all"]).default("true"),
  ...pageQuery,
});

const idParam = (v: unknown) => parse(uuid, v);

export function productsRouter(deps: Deps): Router {
  const r = Router();
  const { db } = deps;

  const barcodeTaken = (storeId: string, code: string | null, exceptId?: string) =>
    code !== null &&
    !!get(db, "SELECT id FROM products WHERE store_id=? AND barcode=? AND id<>?", storeId, code, exceptId ?? "");

  r.get("/products", (req, res) => {
    const qs = parse(listQuery, req.query);
    const storeId = req.store!.id;
    const where = ["store_id=?"];
    const params: (string | number)[] = [storeId];
    if (qs.is_aktif !== "all") {
      where.push("is_aktif=?");
      params.push(qs.is_aktif === "true" ? 1 : 0);
    }
    if (qs.q) {
      where.push("(nama_produk LIKE ? ESCAPE '\\' OR barcode LIKE ? ESCAPE '\\')");
      params.push(likeLiteral(qs.q), likeLiteral(qs.q));
    }
    if (qs.filter === "favorit") where.push("is_favorit=1");
    if (qs.filter === "curah") where.push("jenis_barang='curah'");
    if (qs.filter === "menipis") where.push("CAST(ROUND(stok*1000) AS INTEGER) <= CAST(ROUND(batas_stok_menipis*1000) AS INTEGER)");
    const w = where.join(" AND ");
    const { limit, offset } = paginate(qs.page, qs.limit);

    const out = readTx(db, () => {
      const sum = get<{ total: number; menipis: number }>(
        db,
        `SELECT COUNT(*) total, COALESCE(SUM(CAST(ROUND(stok*1000) AS INTEGER) <= CAST(ROUND(batas_stok_menipis*1000) AS INTEGER)),0) menipis FROM products WHERE ${w}`,
        ...params,
      )!;
      const rows = all<ProductRow>(
        db,
        `SELECT * FROM products WHERE ${w} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      );
      return { sum, rows };
    });
    send(req, res, 200, out.rows.map(productOut), {
      meta: meta(qs.page, qs.limit, out.sum.total),
      summary: { total_produk: out.sum.total, produk_menipis: out.sum.menipis },
    });
  });

  r.post("/products", (req, res) => {
    const body = parse(createBody, req.body);
    const idem = idemFor(req, "POST /products", body);
    const storeId = req.store!.id;
    const stokMilli = qtyMilli(body.stok_awal, body.jenis_barang, "stok_awal", true);
    const batasMilli = qtyMilli(body.batas_stok_menipis, body.jenis_barang, "batas_stok_menipis", true);

    const result = mutate(deps, req, {
      action: "product.create",
      idem,
      exec: (now) => {
        if (barcodeTaken(storeId, body.barcode))
          throw new AppError(409, "BARCODE_DUPLICATE", "Barcode sudah dipakai produk lain.", [{ field: "barcode" }]);
        const id = randomUUID();
        run(
          db,
          `INSERT INTO products (id, store_id, nama_produk, jenis_barang, satuan, harga_jual, harga_modal, stok, batas_stok_menipis, barcode, is_favorit, created_at, updated_at)
           VALUES (?,?,?,?,?,?,?,0,?,?,?,?,?)`,
          id,
          storeId,
          body.nama_produk,
          body.jenis_barang,
          body.satuan,
          body.harga_jual,
          body.harga_modal,
          batasMilli / 1000,
          body.barcode,
          body.is_favorit ? 1 : 0,
          now,
          now,
        );
        if (stokMilli > 0)
          applyMovement(db, {
            storeId,
            product: findProduct(db, storeId, id)!,
            tipe: "masuk",
            sumber: "stok_awal",
            qtyMilli: stokMilli,
            tanggal: localDate(now),
            alasan: "Stok awal",
            catatan: null,
            transactionId: null,
            now,
            field: "stok_awal",
          });
        return { status: 201, data: productOut(findProduct(db, storeId, id)!), resourceId: id };
      },
    });
    sendMutation(req, res, result);
  });

  // Declared before /:id so "barcode" is not treated as an id.
  r.get("/products/barcode/:code", (req, res) => {
    const code = parse(z.string().trim().min(1).max(64), req.params.code);
    const p = get<ProductRow>(
      db,
      "SELECT * FROM products WHERE store_id=? AND barcode=? AND is_aktif=1",
      req.store!.id,
      code,
    );
    if (!p) throw new AppError(404, "NOT_FOUND", "Produk dengan barcode tersebut tidak ditemukan.");
    send(req, res, 200, productOut(p));
  });

  r.get("/products/:id", (req, res) => {
    const id = idParam(req.params.id);
    const p = findProduct(db, req.store!.id, id);
    if (!p) throw new AppError(404, "NOT_FOUND", "Produk tidak ditemukan.");
    send(req, res, 200, {
      ...productOut(p),
      movement_terakhir: recentMovements(db, req.store!.id, id, 5).map(movementOut),
    });
  });

  r.put("/products/:id", (req, res) => {
    const id = idParam(req.params.id);
    const body = parse(updateBody, req.body);
    const storeId = req.store!.id;
    const batasMilli = qtyMilli(body.batas_stok_menipis, body.jenis_barang, "batas_stok_menipis", true);

    const result = mutate(deps, req, {
      action: "product.update",
      exec: (now) => {
        const cur = findProduct(db, storeId, id);
        if (!cur) throw new AppError(404, "NOT_FOUND", "Produk tidak ditemukan.");
        if (cur.version !== body.version)
          throw new AppError(409, "VERSION_CONFLICT", "Produk sudah berubah. Baca ulang.");
        if (barcodeTaken(storeId, body.barcode, id))
          throw new AppError(409, "BARCODE_DUPLICATE", "Barcode sudah dipakai produk lain.", [{ field: "barcode" }]);
        if (cur.jenis_barang !== body.jenis_barang || cur.satuan !== body.satuan) {
          const used = get(db, "SELECT 1 FROM stock_movements WHERE store_id=? AND product_id=? LIMIT 1", storeId, id);
          if (used)
            throw new AppError(409, "PRODUCT_UNIT_LOCKED", "Jenis barang/satuan tidak dapat diubah setelah ada pergerakan stok.");
        }
        const changes = run(
          db,
          `UPDATE products SET nama_produk=?, jenis_barang=?, satuan=?, harga_jual=?, harga_modal=?, batas_stok_menipis=?, barcode=?, is_favorit=?, version=version+1, updated_at=?
           WHERE store_id=? AND id=? AND version=?`,
          body.nama_produk,
          body.jenis_barang,
          body.satuan,
          body.harga_jual,
          body.harga_modal,
          batasMilli / 1000,
          body.barcode,
          body.is_favorit ? 1 : 0,
          now,
          storeId,
          id,
          body.version,
        );
        if (changes !== 1) throw new AppError(409, "VERSION_CONFLICT", "Produk sudah berubah. Baca ulang.");
        return { status: 200, data: productOut(findProduct(db, storeId, id)!), resourceId: id };
      },
    });
    sendMutation(req, res, result);
  });

  r.patch("/products/:id/status", (req, res) => {
    const id = idParam(req.params.id);
    const body = parse(statusBody, req.body);
    const storeId = req.store!.id;
    const result = mutate(deps, req, {
      action: body.is_aktif ? "product.activate" : "product.deactivate",
      exec: (now) => {
        const cur = findProduct(db, storeId, id);
        if (!cur) throw new AppError(404, "NOT_FOUND", "Produk tidak ditemukan.");
        const changes = run(
          db,
          "UPDATE products SET is_aktif=?, version=version+1, updated_at=? WHERE store_id=? AND id=? AND version=?",
          body.is_aktif ? 1 : 0,
          now,
          storeId,
          id,
          body.version,
        );
        if (changes !== 1) throw new AppError(409, "VERSION_CONFLICT", "Produk sudah berubah. Baca ulang.");
        return { status: 200, data: productOut(findProduct(db, storeId, id)!), resourceId: id };
      },
    });
    sendMutation(req, res, result);
  });

  return r;
}

const movementBody = z.strictObject({
  product_id: uuid,
  tipe: z.enum(["masuk", "keluar"]),
  jumlah: z.number(),
  tanggal: z.string().optional(),
  alasan_sumber: text(1, 200),
  catatan: z.string().trim().max(1000).nullable().optional(),
});
const movementQuery = z.strictObject({
  product_id: uuid.optional(),
  tipe: z.enum(["masuk", "keluar"]).optional(),
  from: z.string().optional(),
  to: z.string().optional(),
  ...pageQuery,
});

export function stockRouter(deps: Deps): Router {
  const r = Router();
  const { db } = deps;

  r.post("/stock-movements", (req, res) => {
    const body = parse(movementBody, req.body);
    const idem = idemFor(req, "POST /stock-movements", body);
    const storeId = req.store!.id;
    const today = localDate(toSec(deps.now()));
    const tanggal = body.tanggal ?? today;
    parse(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), tanggal);
    if (tanggal > today) throw new AppError(400, "VALIDATION_ERROR", "Tanggal tidak boleh di masa depan.", [{ field: "tanggal" }]);

    const result = mutate(deps, req, {
      action: "stock.movement",
      idem,
      exec: (now) => {
        const product = findProduct(db, storeId, body.product_id);
        if (!product) throw new AppError(404, "NOT_FOUND", "Produk tidak ditemukan.");
        if (!product.is_aktif) throw new AppError(409, "PRODUCT_INACTIVE", "Produk nonaktif.");
        const qty = qtyMilli(body.jumlah, product.jenis_barang, "jumlah");
        const mv = applyMovement(db, {
          storeId,
          product,
          tipe: body.tipe,
          sumber: "manual",
          qtyMilli: qty,
          tanggal,
          alasan: body.alasan_sumber,
          catatan: body.catatan ?? null,
          transactionId: null,
          now,
        });
        return {
          status: 201,
          data: { ...movementOut(mv), produk: productOut(findProduct(db, storeId, product.id)!) },
          resourceId: mv.id,
          meta: { product_id: product.id, tipe: body.tipe },
        };
      },
    });
    sendMutation(req, res, result);
  });

  r.get("/stock-movements", (req, res) => {
    const qs = parse(movementQuery, req.query);
    const storeId = req.store!.id;
    const where = ["m.store_id=?"];
    const params: (string | number)[] = [storeId];
    if (qs.product_id) (where.push("m.product_id=?"), params.push(qs.product_id));
    if (qs.tipe) (where.push("m.tipe=?"), params.push(qs.tipe));
    for (const [k, op] of [["from", ">="], ["to", "<="]] as const) {
      const v = qs[k];
      if (v) {
        parse(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), v);
        where.push(`m.tanggal ${op} ?`);
        params.push(v);
      }
    }
    const w = where.join(" AND ");
    const { limit, offset } = paginate(qs.page, qs.limit);
    const out = readTx(db, () => ({
      total: get<{ n: number }>(db, `SELECT COUNT(*) n FROM stock_movements m WHERE ${w}`, ...params)!.n,
      rows: all<import("../inventory/service").MovementRow & { nama_produk: string }>(
        db,
        `SELECT m.*, t.no_transaksi, p.nama_produk FROM stock_movements m
         JOIN products p ON p.store_id=m.store_id AND p.id=m.product_id
         LEFT JOIN transactions t ON t.store_id=m.store_id AND t.id=m.transaction_id
         WHERE ${w} ORDER BY m.created_at DESC, m.id DESC LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      ),
    }));
    send(
      req,
      res,
      200,
      out.rows.map((m) => ({ ...movementOut(m), nama_produk: m.nama_produk })),
      { meta: meta(qs.page, qs.limit, out.total) },
    );
  });

  return r;
}
