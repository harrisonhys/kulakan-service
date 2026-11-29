import { Router } from "express";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { all, get, readTx, run } from "../../infra/db";
import type { Deps } from "../../shared/deps";
import { AppError } from "../../shared/errors";
import { idemFor, mutate, send, sendMutation } from "../../shared/mutation";
import { iso, localDate, toSec } from "../../shared/time";
import { likeLiteral, meta, pageQuery, paginate, parse, phone, q100, text, uuid } from "../../shared/validate";
import { DEBT_SELECT, type DebtRow, debtOut, debtPayments, paymentOut } from "../debts/service";

type CustRow = {
  id: string;
  nama: string;
  no_hp: string | null;
  alamat: string | null;
  version: number;
  created_at: number;
  updated_at: number;
  total_sisa: number;
  n_aktif: number;
  n_debts: number;
  n_overdue: number;
  overdue: number;
  next_due: string | null;
};

/** Customers joined with per-customer debt aggregates (as a CTE named cust). */
const custCte = (today: string, storeId: string) => ({
  sql: `WITH agg AS (
      SELECT customer_id,
        SUM(sisa) total_sisa,
        SUM(CASE WHEN sisa>0 THEN 1 ELSE 0 END) n_aktif,
        COUNT(*) n_debts,
        SUM(CASE WHEN sisa>0 AND jatuh_tempo<=? THEN 1 ELSE 0 END) n_overdue,
        SUM(CASE WHEN sisa>0 AND jatuh_tempo<=? THEN sisa ELSE 0 END) overdue,
        MIN(CASE WHEN sisa>0 THEN jatuh_tempo END) next_due
      FROM debts WHERE store_id=? GROUP BY customer_id
    ), cust AS (
      SELECT c.*, COALESCE(a.total_sisa,0) total_sisa, COALESCE(a.n_aktif,0) n_aktif, COALESCE(a.n_debts,0) n_debts,
        COALESCE(a.n_overdue,0) n_overdue, COALESCE(a.overdue,0) overdue, a.next_due
      FROM customers c LEFT JOIN agg a ON a.customer_id=c.id WHERE c.store_id=?
    )`,
  params: [today, today, storeId, storeId] as (string | number)[],
});

const custStatus = (c: CustRow) =>
  c.n_overdue > 0 ? "jatuh_tempo" : c.n_aktif > 0 ? "belum_lunas" : c.n_debts > 0 ? "lunas" : "tanpa_utang";

export const customerOut = (c: CustRow) => ({
  id: c.id,
  nama: c.nama,
  no_hp: c.no_hp,
  alamat: c.alamat,
  total_sisa_utang: c.total_sisa,
  jumlah_tagihan_aktif: c.n_aktif,
  next_due_date: c.next_due,
  status: custStatus(c),
  version: c.version,
  created_at: iso(c.created_at),
  updated_at: iso(c.updated_at),
});

const createBody = z.strictObject({
  nama: text(1, 100),
  no_hp: phone.nullable().optional().transform((v) => v ?? null),
  alamat: z.string().trim().max(500).nullable().optional().transform((v) => v || null),
});
const updateBody = z.strictObject({
  nama: text(1, 100),
  no_hp: phone.nullable().optional().transform((v) => v ?? null),
  alamat: z.string().trim().max(500).nullable().optional().transform((v) => v || null),
  version: z.number().int().min(1),
});
const listQuery = z.strictObject({
  q: q100,
  status: z.enum(["belum_lunas", "jatuh_tempo", "lunas"]).optional(),
  ...pageQuery,
});

export function customersRouter(deps: Deps): Router {
  const r = Router();
  const { db } = deps;
  const today = () => localDate(toSec(deps.now()));

  const loadCustomer = (storeId: string, id: string) => {
    const c = custCte(today(), storeId);
    return get<CustRow>(db, `${c.sql} SELECT * FROM cust WHERE id=?`, ...c.params, id);
  };

  r.get("/customers", (req, res) => {
    const qs = parse(listQuery, req.query);
    const storeId = req.store!.id;
    const t = today();
    const c = custCte(t, storeId);
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (qs.q) {
      where.push("(nama LIKE ? ESCAPE '\\' OR no_hp LIKE ? ESCAPE '\\')");
      params.push(likeLiteral(qs.q), likeLiteral(qs.q));
    }
    if (qs.status === "belum_lunas") where.push("n_aktif>0");
    if (qs.status === "jatuh_tempo") where.push("n_overdue>0");
    if (qs.status === "lunas") where.push("n_debts>0 AND n_aktif=0");
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const { limit, offset } = paginate(qs.page, qs.limit);

    const out = readTx(db, () => ({
      global: get<{ total_sisa: number; berutang: number; jatuh_tempo: number }>(
        db,
        `${c.sql} SELECT COALESCE(SUM(total_sisa),0) total_sisa, COALESCE(SUM(n_aktif>0),0) berutang, COALESCE(SUM(n_overdue>0),0) jatuh_tempo FROM cust`,
        ...c.params,
      )!,
      total: get<{ n: number }>(db, `${c.sql} SELECT COUNT(*) n FROM cust ${w}`, ...c.params, ...params)!.n,
      rows: all<CustRow>(
        db,
        `${c.sql} SELECT * FROM cust ${w} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
        ...c.params,
        ...params,
        limit,
        offset,
      ),
    }));
    send(req, res, 200, out.rows.map(customerOut), {
      meta: meta(qs.page, qs.limit, out.total),
      summary: {
        total_sisa_utang: out.global.total_sisa,
        jumlah_pelanggan_berutang: out.global.berutang,
        jumlah_pelanggan_jatuh_tempo_hari_ini: out.global.jatuh_tempo,
        jumlah_pelanggan_hasil_filter: out.total,
      },
    });
  });

  r.post("/customers", (req, res) => {
    const body = parse(createBody, req.body);
    const idem = idemFor(req, "POST /customers", body);
    const storeId = req.store!.id;
    const result = mutate(deps, req, {
      action: "customer.create",
      idem,
      exec: (now) => {
        const id = randomUUID();
        run(
          db,
          "INSERT INTO customers (id, store_id, nama, no_hp, alamat, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
          id,
          storeId,
          body.nama,
          body.no_hp,
          body.alamat,
          now,
          now,
        );
        return { status: 201, data: customerOut(loadCustomer(storeId, id)!), resourceId: id };
      },
    });
    sendMutation(req, res, result);
  });

  r.get("/customers/:id", (req, res) => {
    const id = parse(uuid, req.params.id);
    const storeId = req.store!.id;
    const t = today();
    const out = readTx(db, () => {
      const c = loadCustomer(storeId, id);
      if (!c) return null;
      const active = all<DebtRow>(
        db,
        `${DEBT_SELECT} WHERE d.store_id=? AND d.customer_id=? AND d.sisa>0 ORDER BY d.jatuh_tempo ASC, d.id ASC`,
        storeId,
        id,
      );
      const paid = all<DebtRow>(
        db,
        `${DEBT_SELECT} WHERE d.store_id=? AND d.customer_id=? AND d.sisa=0 ORDER BY d.created_at DESC, d.id DESC LIMIT 10`,
        storeId,
        id,
      );
      const payments = all<import("../debts/service").PaymentRow>(
        db,
        `SELECT p.*, d.no_utang FROM debt_payments p JOIN debts d ON d.store_id=p.store_id AND d.id=p.debt_id
         WHERE p.store_id=? AND d.customer_id=? ORDER BY p.tanggal_bayar DESC, p.created_at DESC, p.id DESC LIMIT 10`,
        storeId,
        id,
      );
      return { c, active, paid, payments };
    });
    if (!out) throw new AppError(404, "NOT_FOUND", "Pelanggan tidak ditemukan.");
    send(req, res, 200, {
      ...customerOut(out.c),
      overdue_balance: out.c.overdue,
      jumlah_jatuh_tempo_hari_ini: out.c.n_overdue,
      utang_aktif: out.active.map((d) => debtOut(d, t)),
      pembayaran_terakhir: out.payments.map(paymentOut),
      utang_lunas_terakhir: out.paid.map((d) => debtOut(d, t)),
    });
  });

  r.put("/customers/:id", (req, res) => {
    const id = parse(uuid, req.params.id);
    const body = parse(updateBody, req.body);
    const storeId = req.store!.id;
    const result = mutate(deps, req, {
      action: "customer.update",
      exec: (now) => {
        const cur = get<{ version: number }>(db, "SELECT version FROM customers WHERE store_id=? AND id=?", storeId, id);
        if (!cur) throw new AppError(404, "NOT_FOUND", "Pelanggan tidak ditemukan.");
        const changes = run(
          db,
          "UPDATE customers SET nama=?, no_hp=?, alamat=?, version=version+1, updated_at=? WHERE store_id=? AND id=? AND version=?",
          body.nama,
          body.no_hp,
          body.alamat,
          now,
          storeId,
          id,
          body.version,
        );
        if (changes !== 1) throw new AppError(409, "VERSION_CONFLICT", "Pelanggan sudah berubah. Baca ulang.");
        return { status: 200, data: customerOut(loadCustomer(storeId, id)!), resourceId: id };
      },
    });
    sendMutation(req, res, result);
  });

  return r;
}
