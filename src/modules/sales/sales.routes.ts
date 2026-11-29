import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { all, get, readTx, run } from "../../infra/db";
import type { Deps } from "../../shared/deps";
import { AppError } from "../../shared/errors";
import { MAX_MONEY_TOTAL, fromMilli, lineAmount, qtyMilli } from "../../shared/money";
import { idemFor, mutate, send, sendMutation } from "../../shared/mutation";
import { addDays, daysBetween, dayStart, iso, localDate, toSec } from "../../shared/time";
import { dateStr, likeLiteral, meta, pageQuery, paginate, parse, q100, uuid } from "../../shared/validate";
import { debtStatus, insertDebt, nextDocNumber } from "../debts/service";
import { type ProductRow, applyMovement, findProduct } from "../inventory/service";

const checkoutBody = z.strictObject({
  customer_id: uuid.nullable().optional(),
  metode_bayar: z.enum(["tunai", "utang"]),
  uang_diterima: z.number().int().min(0).max(MAX_MONEY_TOTAL),
  jatuh_tempo: dateStr.optional(),
  items: z
    .array(z.strictObject({ product_id: uuid, jumlah: z.number() }))
    .min(1)
    .max(100),
  expected_total: z.number().int().min(0).optional(),
});

const listQuery = z.strictObject({
  q: q100,
  from: dateStr.optional(),
  to: dateStr.optional(),
  metode: z.enum(["semua", "tunai", "utang"]).default("semua"),
  ...pageQuery,
});

type TxRow = {
  id: string;
  store_id: string;
  customer_id: string | null;
  no_transaksi: string;
  total: number;
  modal_total: number;
  metode_bayar: string;
  uang_diterima: number;
  pembayaran_awal: number;
  kembalian: number;
  utang_awal: number;
  toko_snapshot: string;
  pelanggan_snapshot: string;
  created_at: number;
};
type ItemRow = {
  product_id: string;
  nama_produk: string;
  jenis_barang: string;
  satuan: string;
  jumlah: number;
  harga_satuan: number;
  subtotal: number;
};

export function receipt(deps: Deps, storeId: string, txId: string, today: string) {
  const { db } = deps;
  const t = get<TxRow>(db, "SELECT * FROM transactions WHERE store_id=? AND id=?", storeId, txId);
  if (!t) return null;
  const items = all<ItemRow>(
    db,
    "SELECT * FROM transaction_item WHERE store_id=? AND transaction_id=? ORDER BY rowid",
    storeId,
    txId,
  );
  const d = get<{ id: string; no_utang: string; nominal: number; sisa: number; jatuh_tempo: string }>(
    db,
    "SELECT id, no_utang, nominal, sisa, jatuh_tempo FROM debts WHERE store_id=? AND transaction_id=?",
    storeId,
    txId,
  );
  return {
    id: t.id,
    no_transaksi: t.no_transaksi,
    created_at: iso(t.created_at),
    toko: JSON.parse(t.toko_snapshot),
    pelanggan: JSON.parse(t.pelanggan_snapshot),
    metode_bayar: t.metode_bayar,
    status: t.utang_awal === 0 || (d?.sisa ?? 0) === 0 ? "lunas" : "belum_lunas",
    items: items.map((i) => ({
      product_id: i.product_id,
      nama_produk: i.nama_produk,
      jenis_barang: i.jenis_barang,
      jumlah: i.jumlah,
      satuan: i.satuan,
      harga_satuan: i.harga_satuan,
      subtotal: i.subtotal,
    })),
    total: t.total,
    uang_diterima: t.uang_diterima,
    pembayaran_awal: t.pembayaran_awal,
    kembalian: t.kembalian,
    utang_awal: t.utang_awal,
    debt: d
      ? {
          id: d.id,
          no_utang: d.no_utang,
          nominal: d.nominal,
          sisa: d.sisa,
          jatuh_tempo: d.jatuh_tempo,
          status: debtStatus(d.sisa, d.jatuh_tempo, today),
        }
      : null,
  };
}

export function salesRouter(deps: Deps): Router {
  const r = Router();
  const { db } = deps;
  const today = () => localDate(toSec(deps.now()));

  r.post("/transactions", (req, res) => {
    const body = parse(checkoutBody, req.body);
    const idem = idemFor(req, "POST /transactions", body);
    const store = req.store!;
    const storeId = store.id;
    const t = today();

    const ids = body.items.map((i) => i.product_id);
    if (new Set(ids).size !== ids.length)
      throw new AppError(400, "VALIDATION_ERROR", "product_id tidak boleh duplikat dalam satu transaksi.", [{ field: "items" }]);
    if (body.metode_bayar === "tunai" && body.jatuh_tempo !== undefined)
      throw new AppError(400, "VALIDATION_ERROR", "jatuh_tempo hanya untuk metode utang.", [{ field: "jatuh_tempo" }]);
    if (body.metode_bayar === "utang") {
      if (!body.customer_id)
        throw new AppError(400, "VALIDATION_ERROR", "customer_id wajib untuk utang.", [{ field: "customer_id" }]);
      if (!body.jatuh_tempo)
        throw new AppError(400, "VALIDATION_ERROR", "jatuh_tempo wajib untuk utang.", [{ field: "jatuh_tempo" }]);
      if (body.jatuh_tempo < t)
        throw new AppError(400, "VALIDATION_ERROR", "jatuh_tempo minimal hari ini.", [{ field: "jatuh_tempo" }]);
    }

    const result = mutate(deps, req, {
      action: "transaction.create",
      idem,
      exec: (now) => {
        const customer = body.customer_id
          ? get<{ id: string; nama: string }>(db, "SELECT id, nama FROM customers WHERE store_id=? AND id=?", storeId, body.customer_id)
          : null;
        if (body.customer_id && !customer) throw new AppError(404, "NOT_FOUND", "Pelanggan tidak ditemukan.");

        const lines: { p: ProductRow; milli: number; subtotal: number; modal: number }[] = [];
        body.items.forEach((it, i) => {
          const p = findProduct(db, storeId, it.product_id);
          if (!p) throw new AppError(404, "NOT_FOUND", "Produk tidak ditemukan.", [{ field: `items[${i}].product_id` }]);
          if (!p.is_aktif)
            throw new AppError(409, "PRODUCT_INACTIVE", `Produk ${p.nama_produk} nonaktif.`, [{ field: `items[${i}].product_id` }]);
          const milli = qtyMilli(it.jumlah, p.jenis_barang, `items[${i}].jumlah`);
          const subtotal = lineAmount(p.harga_jual, milli);
          const modal = lineAmount(p.harga_modal, milli);
          if (subtotal > MAX_MONEY_TOTAL || modal > MAX_MONEY_TOTAL)
            throw new AppError(400, "VALIDATION_ERROR", "Subtotal melebihi batas.", [{ field: `items[${i}].jumlah` }]);
          lines.push({ p, milli, subtotal, modal });
        });
        const total = lines.reduce((s, l) => s + l.subtotal, 0);
        const modalTotal = lines.reduce((s, l) => s + l.modal, 0);
        if (total > MAX_MONEY_TOTAL)
          throw new AppError(400, "VALIDATION_ERROR", "Total melebihi batas.", [{ field: "items" }]);
        if (body.expected_total !== undefined && body.expected_total !== total)
          throw new AppError(409, "PRICE_CHANGED", "Harga berubah. Periksa total terbaru.", [{ field: "expected_total", total }]);

        let pembayaranAwal: number;
        let kembalian = 0;
        if (body.metode_bayar === "tunai") {
          if (body.uang_diterima < total)
            throw new AppError(400, "VALIDATION_ERROR", "Uang diterima kurang dari total. Pilih utang untuk membayar sebagian.", [
              { field: "uang_diterima", total },
            ]);
          pembayaranAwal = total;
          kembalian = body.uang_diterima - total;
        } else {
          if (total === 0)
            throw new AppError(400, "VALIDATION_ERROR", "Transaksi bernilai nol hanya boleh tunai.", [{ field: "metode_bayar" }]);
          if (body.uang_diterima >= total)
            throw new AppError(400, "VALIDATION_ERROR", "Uang diterima mencakup total. Gunakan metode tunai.", [{ field: "uang_diterima" }]);
          pembayaranAwal = body.uang_diterima;
        }

        const txId = randomUUID();
        run(
          db,
          `INSERT INTO transactions (id, store_id, customer_id, no_transaksi, total, modal_total, metode_bayar, uang_diterima, pembayaran_awal, kembalian, utang_awal, toko_snapshot, pelanggan_snapshot, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          txId,
          storeId,
          customer?.id ?? null,
          nextDocNumber(db, storeId, "TRX", t),
          total,
          modalTotal,
          body.metode_bayar,
          body.uang_diterima,
          pembayaranAwal,
          kembalian,
          total - pembayaranAwal,
          JSON.stringify({ nama_toko: store.nama_toko, alamat: store.alamat, no_hp: store.no_hp }),
          JSON.stringify({ id: customer?.id ?? null, nama: customer?.nama ?? "Umum" }),
          now,
        );
        lines.forEach((l, i) => {
          run(
            db,
            `INSERT INTO transaction_item (id, store_id, transaction_id, product_id, nama_produk, jenis_barang, satuan, jumlah, harga_satuan, harga_modal, subtotal, modal_subtotal)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
            randomUUID(),
            storeId,
            txId,
            l.p.id,
            l.p.nama_produk,
            l.p.jenis_barang,
            l.p.satuan,
            fromMilli(l.milli),
            l.p.harga_jual,
            l.p.harga_modal,
            l.subtotal,
            l.modal,
          );
          applyMovement(db, {
            storeId,
            product: l.p,
            tipe: "keluar",
            sumber: "penjualan",
            qtyMilli: l.milli,
            tanggal: t,
            alasan: "Penjualan",
            catatan: null,
            transactionId: txId,
            now,
            field: `items[${i}].jumlah`,
          });
        });
        if (body.metode_bayar === "utang")
          insertDebt(db, {
            storeId,
            customerId: customer!.id,
            transactionId: txId,
            nominal: total,
            initialPaid: pembayaranAwal,
            tanggalBelanja: t,
            jatuhTempo: body.jatuh_tempo!,
            catatan: null,
            now,
          });
        return {
          status: 201,
          data: receipt(deps, storeId, txId, t),
          resourceId: txId,
          meta: { total, metode: body.metode_bayar, items: lines.length },
        };
      },
    });
    sendMutation(req, res, result);
  });

  r.get("/transactions", (req, res) => {
    const qs = parse(listQuery, req.query);
    const storeId = req.store!.id;
    const t = today();
    const from = qs.from ?? qs.to ?? t;
    const to = qs.to ?? (from > t ? from : t);
    if (to < from) throw new AppError(400, "VALIDATION_ERROR", "to tidak boleh sebelum from.", [{ field: "to" }]);
    if (daysBetween(from, to) > 365)
      throw new AppError(400, "VALIDATION_ERROR", "Rentang maksimum 366 hari.", [{ field: "to" }]);
    const where = ["t.store_id=?", "t.created_at>=?", "t.created_at<?"];
    const params: (string | number)[] = [storeId, dayStart(from), dayStart(addDays(to, 1))];
    if (qs.metode !== "semua") (where.push("t.metode_bayar=?"), params.push(qs.metode));
    if (qs.q) {
      where.push("(t.no_transaksi LIKE ? ESCAPE '\\' OR json_extract(t.pelanggan_snapshot,'$.nama') LIKE ? ESCAPE '\\')");
      params.push(likeLiteral(qs.q), likeLiteral(qs.q));
    }
    const w = where.join(" AND ");
    const { limit, offset } = paginate(qs.page, qs.limit);
    const out = readTx(db, () => ({
      sum: get<{ n: number; penjualan: number; awal: number; utang: number }>(
        db,
        `SELECT COUNT(*) n, COALESCE(SUM(t.total),0) penjualan, COALESCE(SUM(t.pembayaran_awal),0) awal, COALESCE(SUM(t.utang_awal),0) utang
         FROM transactions t WHERE ${w}`,
        ...params,
      )!,
      rows: all<TxRow & { n_items: number; sisa: number | null }>(
        db,
        `SELECT t.*, (SELECT COUNT(*) FROM transaction_item i WHERE i.store_id=t.store_id AND i.transaction_id=t.id) n_items, d.sisa
         FROM transactions t LEFT JOIN debts d ON d.store_id=t.store_id AND d.transaction_id=t.id
         WHERE ${w} ORDER BY t.created_at DESC, t.id DESC LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      ),
    }));
    send(
      req,
      res,
      200,
      out.rows.map((x) => ({
        id: x.id,
        no_transaksi: x.no_transaksi,
        created_at: iso(x.created_at),
        pelanggan: JSON.parse(x.pelanggan_snapshot),
        jumlah_jenis_produk: x.n_items,
        total: x.total,
        metode_bayar: x.metode_bayar,
        status: x.utang_awal === 0 || (x.sisa ?? 0) === 0 ? "lunas" : "belum_lunas",
      })),
      {
        meta: meta(qs.page, qs.limit, out.sum.n),
        summary: {
          from,
          to,
          jumlah_transaksi: out.sum.n,
          penjualan: out.sum.penjualan,
          pembayaran_awal: out.sum.awal,
          utang_baru: out.sum.utang,
        },
      },
    );
  });

  r.get("/transactions/:id", (req, res) => {
    const id = parse(uuid, req.params.id);
    const rc = receipt(deps, req.store!.id, id, today());
    if (!rc) throw new AppError(404, "NOT_FOUND", "Transaksi tidak ditemukan.");
    send(req, res, 200, rc);
  });

  return r;
}
