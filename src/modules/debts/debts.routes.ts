import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { all, get, readTx, run } from "../../infra/db";
import type { Deps } from "../../shared/deps";
import { AppError } from "../../shared/errors";
import { MAX_MONEY_TOTAL } from "../../shared/money";
import { idemFor, mutate, send, sendMutation } from "../../shared/mutation";
import { localDate, toSec } from "../../shared/time";
import { dateStr, likeLiteral, meta, pageQuery, paginate, parse, q100, text, uuid } from "../../shared/validate";
import {
  DEBT_SELECT,
  type DebtRow,
  type PaymentRow,
  debtOut,
  debtPayments,
  debtStatus,
  findDebt,
  insertDebt,
  paymentOut,
} from "./service";

const listQuery = z.strictObject({
  customer_id: uuid.optional(),
  status: z.enum(["belum_lunas", "jatuh_tempo", "lunas", "semua"]).default("belum_lunas"),
  q: q100,
  ...pageQuery,
});
const manualBody = z.strictObject({
  customer_id: uuid,
  nominal: z.number().int().min(1).max(MAX_MONEY_TOTAL),
  tanggal_belanja: dateStr.optional(),
  jatuh_tempo: dateStr,
  catatan: z.string().trim().max(1000).nullable().optional().transform((v) => v || null),
});
const paymentBody = z.strictObject({
  nominal: z.number().int().min(1).max(MAX_MONEY_TOTAL),
  tanggal_bayar: dateStr.optional(),
  metode: z.literal("tunai").default("tunai"),
  catatan: z.string().trim().max(1000).nullable().optional().transform((v) => v || null),
});
const paymentsQuery = z.strictObject({ debt_id: uuid.optional(), customer_id: uuid.optional(), ...pageQuery });

export function debtsRouter(deps: Deps): Router {
  const r = Router();
  const { db } = deps;
  const today = () => localDate(toSec(deps.now()));

  r.get("/debts", (req, res) => {
    const qs = parse(listQuery, req.query);
    const storeId = req.store!.id;
    const t = today();
    const where = ["d.store_id=?"];
    const params: (string | number)[] = [storeId];
    if (qs.customer_id) (where.push("d.customer_id=?"), params.push(qs.customer_id));
    if (qs.status === "lunas") where.push("d.sisa=0");
    else if (qs.status === "belum_lunas") where.push("d.sisa>0");
    else if (qs.status === "jatuh_tempo") (where.push("d.sisa>0 AND d.jatuh_tempo<=?"), params.push(t));
    if (qs.q) {
      where.push("(d.no_utang LIKE ? ESCAPE '\\' OR c.nama LIKE ? ESCAPE '\\' OR c.no_hp LIKE ? ESCAPE '\\')");
      const l = likeLiteral(qs.q);
      params.push(l, l, l);
    }
    const w = where.join(" AND ");
    const { limit, offset } = paginate(qs.page, qs.limit);
    const out = readTx(db, () => ({
      sum: get<{ n: number; sisa: number }>(
        db,
        `SELECT COUNT(*) n, COALESCE(SUM(d.sisa),0) sisa FROM debts d JOIN customers c ON c.store_id=d.store_id AND c.id=d.customer_id WHERE ${w}`,
        ...params,
      )!,
      rows: all<DebtRow>(
        db,
        `${DEBT_SELECT} WHERE ${w} ORDER BY d.created_at DESC, d.id DESC LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      ),
    }));
    send(req, res, 200, out.rows.map((d) => debtOut(d, t)), {
      meta: meta(qs.page, qs.limit, out.sum.n),
      summary: { jumlah_tagihan: out.sum.n, total_sisa: out.sum.sisa },
    });
  });

  r.get("/debts/:id", (req, res) => {
    const id = parse(uuid, req.params.id);
    const storeId = req.store!.id;
    const out = readTx(db, () => {
      const d = findDebt(db, storeId, id);
      return d && { d, payments: debtPayments(db, storeId, id, 20) };
    });
    if (!out) throw new AppError(404, "NOT_FOUND", "Utang tidak ditemukan.");
    send(req, res, 200, { ...debtOut(out.d, today()), pembayaran: out.payments.map(paymentOut) });
  });

  r.post("/debts", (req, res) => {
    const body = parse(manualBody, req.body);
    const idem = idemFor(req, "POST /debts", body);
    const storeId = req.store!.id;
    const t = today();
    const tanggalBelanja = body.tanggal_belanja ?? t;
    if (tanggalBelanja > t)
      throw new AppError(400, "VALIDATION_ERROR", "tanggal_belanja tidak boleh di masa depan.", [{ field: "tanggal_belanja" }]);
    if (body.jatuh_tempo < tanggalBelanja)
      throw new AppError(400, "VALIDATION_ERROR", "jatuh_tempo tidak boleh sebelum tanggal_belanja.", [{ field: "jatuh_tempo" }]);

    const result = mutate(deps, req, {
      action: "debt.create",
      idem,
      exec: (now) => {
        if (!get(db, "SELECT 1 FROM customers WHERE store_id=? AND id=?", storeId, body.customer_id))
          throw new AppError(404, "NOT_FOUND", "Pelanggan tidak ditemukan.");
        const id = insertDebt(db, {
          storeId,
          customerId: body.customer_id,
          transactionId: null,
          nominal: body.nominal,
          initialPaid: 0,
          tanggalBelanja,
          jatuhTempo: body.jatuh_tempo,
          catatan: body.catatan,
          now,
        });
        return {
          status: 201,
          data: { ...debtOut(findDebt(db, storeId, id)!, t), pembayaran: [] },
          resourceId: id,
          meta: { nominal: body.nominal },
        };
      },
    });
    sendMutation(req, res, result);
  });

  r.post("/debts/:id/payments", (req, res) => {
    const id = parse(uuid, req.params.id);
    const body = parse(paymentBody, req.body);
    const idem = idemFor(req, `POST /debts/:id/payments#${id}`, body);
    const storeId = req.store!.id;
    const t = today();
    const tanggalBayar = body.tanggal_bayar ?? t;
    if (tanggalBayar > t)
      throw new AppError(400, "VALIDATION_ERROR", "tanggal_bayar tidak boleh di masa depan.", [{ field: "tanggal_bayar" }]);

    const result = mutate(deps, req, {
      action: "debt.payment",
      idem,
      exec: (now) => {
        const d = findDebt(db, storeId, id);
        if (!d) throw new AppError(404, "NOT_FOUND", "Utang tidak ditemukan.");
        if (d.sisa === 0) throw new AppError(409, "DEBT_ALREADY_PAID", "Tagihan sudah lunas.");
        if (tanggalBayar < d.tanggal_belanja)
          throw new AppError(400, "VALIDATION_ERROR", "tanggal_bayar tidak boleh sebelum tanggal_belanja.", [{ field: "tanggal_bayar" }]);
        if (body.nominal > d.sisa)
          throw new AppError(400, "VALIDATION_ERROR", "Nominal melebihi sisa utang.", [{ field: "nominal", sisa: d.sisa }]);
        const changes = run(db, "UPDATE debts SET sisa=sisa-? WHERE store_id=? AND id=? AND sisa>=?", body.nominal, storeId, id, body.nominal);
        if (changes !== 1) throw new AppError(409, "DEBT_ALREADY_PAID", "Sisa utang berubah. Baca ulang.");
        const pid = randomUUID();
        run(
          db,
          `INSERT INTO debt_payments (id, store_id, debt_id, nominal, tanggal_bayar, metode, sumber, catatan, created_at)
           VALUES (?,?,?,?,?,'tunai','cicilan',?,?)`,
          pid,
          storeId,
          id,
          body.nominal,
          tanggalBayar,
          body.catatan,
          now,
        );
        const nd = findDebt(db, storeId, id)!;
        const payment = get<PaymentRow>(db, "SELECT * FROM debt_payments WHERE id=?", pid)!;
        const cust = get<{ s: number }>(db, "SELECT COALESCE(SUM(sisa),0) s FROM debts WHERE store_id=? AND customer_id=?", storeId, nd.customer_id)!;
        return {
          status: 201,
          data: {
            payment: paymentOut(payment),
            debt: {
              id: nd.id,
              nominal: nd.nominal,
              paid_total: nd.nominal - nd.sisa,
              sisa: nd.sisa,
              status: debtStatus(nd.sisa, nd.jatuh_tempo, t),
              jatuh_tempo: nd.jatuh_tempo,
            },
            customer_summary: { id: nd.customer_id, total_sisa_utang: cust.s },
          },
          resourceId: pid,
          meta: { debt_id: id, nominal: body.nominal },
        };
      },
    });
    sendMutation(req, res, result);
  });

  r.get("/debt-payments", (req, res) => {
    const qs = parse(paymentsQuery, req.query);
    const storeId = req.store!.id;
    if (qs.debt_id && qs.customer_id) {
      const d = findDebt(db, storeId, qs.debt_id);
      if (!d) throw new AppError(404, "NOT_FOUND", "Utang tidak ditemukan.");
      if (d.customer_id !== qs.customer_id)
        throw new AppError(400, "VALIDATION_ERROR", "debt_id dan customer_id tidak konsisten.");
    }
    const where = ["p.store_id=?"];
    const params: (string | number)[] = [storeId];
    if (qs.debt_id) (where.push("p.debt_id=?"), params.push(qs.debt_id));
    if (qs.customer_id) (where.push("d.customer_id=?"), params.push(qs.customer_id));
    const w = where.join(" AND ");
    const { limit, offset } = paginate(qs.page, qs.limit);
    const from = "FROM debt_payments p JOIN debts d ON d.store_id=p.store_id AND d.id=p.debt_id";
    const out = readTx(db, () => ({
      sum: get<{ n: number; total: number }>(db, `SELECT COUNT(*) n, COALESCE(SUM(p.nominal),0) total ${from} WHERE ${w}`, ...params)!,
      rows: all<PaymentRow>(
        db,
        `SELECT p.*, d.no_utang ${from} WHERE ${w} ORDER BY p.tanggal_bayar DESC, p.created_at DESC, p.id DESC LIMIT ? OFFSET ?`,
        ...params,
        limit,
        offset,
      ),
    }));
    send(req, res, 200, out.rows.map(paymentOut), {
      meta: meta(qs.page, qs.limit, out.sum.n),
      summary: { total_pembayaran: out.sum.total },
    });
  });

  return r;
}
