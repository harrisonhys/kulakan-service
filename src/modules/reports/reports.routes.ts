import { Router } from "express";
import { z } from "zod";
import { all, get, readTx } from "../../infra/db";
import type { Database } from "bun:sqlite";
import type { Deps } from "../../shared/deps";
import { send } from "../../shared/mutation";
import { addDays, dayStart, iso, localDate, localDateSql, monthRange, toSec } from "../../shared/time";
import { dateStr, monthStr, parse } from "../../shared/validate";
import { debtOut, DEBT_SELECT, type DebtRow } from "../debts/service";
import { type ProductRow, productOut } from "../inventory/service";

type Range = { fromSec: number; toSec: number; fromDate: string; toDate: string }; // [from, to) and inclusive dates

const rangeOfDay = (d: string): Range => ({ fromSec: dayStart(d), toSec: dayStart(addDays(d, 1)), fromDate: d, toDate: d });

export function salesSummary(db: Database, storeId: string, r: Range) {
  const s = get<{ n: number; penjualan: number; modal: number; tunai: number; utang: number }>(
    db,
    `SELECT COUNT(*) n, COALESCE(SUM(total),0) penjualan, COALESCE(SUM(modal_total),0) modal,
            COALESCE(SUM(pembayaran_awal),0) tunai, COALESCE(SUM(utang_awal),0) utang
     FROM transactions WHERE store_id=? AND created_at>=? AND created_at<?`,
    storeId,
    r.fromSec,
    r.toSec,
  )!;
  const cicilan = get<{ n: number }>(
    db,
    "SELECT COALESCE(SUM(nominal),0) n FROM debt_payments WHERE store_id=? AND sumber='cicilan' AND tanggal_bayar>=? AND tanggal_bayar<=?",
    storeId,
    r.fromDate,
    r.toDate,
  )!.n;
  return {
    penjualan: s.penjualan,
    modal_barang_terjual: s.modal,
    laba_sederhana: s.penjualan - s.modal,
    jumlah_transaksi: s.n,
    tunai_penjualan: s.tunai,
    utang_baru: s.utang,
    cicilan_diterima: cicilan,
    total_penerimaan_tunai: s.tunai + cicilan,
  };
}

const lowStockWhere = "is_aktif=1 AND CAST(ROUND(stok*1000) AS INTEGER) <= CAST(ROUND(batas_stok_menipis*1000) AS INTEGER)";

export function reportsRouter(deps: Deps): Router {
  const r = Router();
  const { db } = deps;
  const now = () => toSec(deps.now());

  r.get("/dashboard", (req, res) => {
    const qs = parse(z.strictObject({ date: dateStr.optional() }), req.query);
    const storeId = req.store!.id;
    const t = localDate(now());
    const date = qs.date ?? t;
    const out = readTx(db, () => {
      const s = salesSummary(db, storeId, rangeOfDay(date));
      const low = get<{ n: number }>(db, `SELECT COUNT(*) n FROM products WHERE store_id=? AND ${lowStockWhere}`, storeId)!.n;
      const lowItems = all<ProductRow>(
        db,
        `SELECT * FROM products WHERE store_id=? AND ${lowStockWhere} ORDER BY stok ASC, id ASC LIMIT 5`,
        storeId,
      );
      const due = get<{ tagihan: number; pelanggan: number; sisa: number }>(
        db,
        "SELECT COUNT(*) tagihan, COUNT(DISTINCT customer_id) pelanggan, COALESCE(SUM(sisa),0) sisa FROM debts WHERE store_id=? AND sisa>0 AND jatuh_tempo<=?",
        storeId,
        t,
      )!;
      const dueItems = all<DebtRow>(
        db,
        `${DEBT_SELECT} WHERE d.store_id=? AND d.sisa>0 AND d.jatuh_tempo<=? ORDER BY d.jatuh_tempo ASC, d.id ASC LIMIT 5`,
        storeId,
        t,
      );
      const last = all<{ id: string; no_transaksi: string; total: number; metode_bayar: string; pelanggan_snapshot: string; created_at: number }>(
        db,
        "SELECT id, no_transaksi, total, metode_bayar, pelanggan_snapshot, created_at FROM transactions WHERE store_id=? ORDER BY created_at DESC, id DESC LIMIT 5",
        storeId,
      );
      const rev = get<{ data_revision: number }>(db, "SELECT data_revision FROM stores WHERE id=?", storeId)!.data_revision;
      return { s, low, lowItems, due, dueItems, last, rev };
    });
    send(req, res, 200, {
      tanggal: date,
      timezone: deps.config.STORE_TIMEZONE,
      ringkasan: {
        penjualan: out.s.penjualan,
        modal_barang_terjual: out.s.modal_barang_terjual,
        laba_sederhana: out.s.laba_sederhana,
        jumlah_transaksi: out.s.jumlah_transaksi,
        tunai_penjualan: out.s.tunai_penjualan,
        utang_baru: out.s.utang_baru,
      },
      stok_menipis: { total: out.low, items: out.lowItems.map(productOut) },
      utang_jatuh_tempo: {
        total_tagihan: out.due.tagihan,
        total_pelanggan: out.due.pelanggan,
        total_sisa: out.due.sisa,
        items: out.dueItems.map((d) => {
          const o = debtOut(d, t);
          return {
            customer_id: d.customer_id,
            nama: d.customer_nama,
            debt_id: d.id,
            no_utang: d.no_utang,
            sisa: d.sisa,
            jatuh_tempo: d.jatuh_tempo,
            due_today: o.due_today,
          };
        }),
      },
      transaksi_terakhir: out.last.map((x) => ({
        id: x.id,
        no_transaksi: x.no_transaksi,
        pelanggan: JSON.parse(x.pelanggan_snapshot),
        total: x.total,
        metode_bayar: x.metode_bayar,
        created_at: iso(x.created_at),
      })),
      as_of: iso(now()),
      data_revision: out.rev,
    });
  });

  r.get("/reports/daily", (req, res) => {
    const qs = parse(z.strictObject({ date: dateStr.optional() }), req.query);
    const storeId = req.store!.id;
    const date = qs.date ?? localDate(now());
    const out = readTx(db, () => {
      const s = salesSummary(db, storeId, rangeOfDay(date));
      const nominal = get<{ n: number }>(db, "SELECT COALESCE(SUM(nominal),0) n FROM debts WHERE store_id=? AND tanggal_belanja=?", storeId, date)!.n;
      const awal = get<{ n: number }>(
        db,
        "SELECT COALESCE(SUM(nominal),0) n FROM debt_payments WHERE store_id=? AND sumber='awal_kasir' AND tanggal_bayar=?",
        storeId,
        date,
      )!.n;
      const rev = get<{ data_revision: number }>(db, "SELECT data_revision FROM stores WHERE id=?", storeId)!.data_revision;
      return { s, nominal, awal, rev };
    });
    send(req, res, 200, {
      tanggal: date,
      timezone: deps.config.STORE_TIMEZONE,
      ringkasan: out.s,
      piutang: { nominal_tercatat: out.nominal, pembayaran_awal_utang: out.awal, cicilan_diterima: out.s.cicilan_diterima },
      as_of: iso(now()),
      data_revision: out.rev,
    });
  });

  r.get("/reports/monthly", (req, res) => {
    const qs = parse(z.strictObject({ month: monthStr.optional() }), req.query);
    const storeId = req.store!.id;
    const month = qs.month ?? localDate(now()).slice(0, 7);
    const { first, last, nextFirst } = monthRange(month);
    const range: Range = { fromSec: dayStart(first), toSec: dayStart(nextFirst), fromDate: first, toDate: last };

    const out = readTx(db, () => {
      const s = salesSummary(db, storeId, range);
      const ds = localDateSql("created_at");
      const perDay = new Map(
        all<{ d: string; penjualan: number; n: number; modal: number }>(
          db,
          `SELECT ${ds} d, SUM(total) penjualan, COUNT(*) n, SUM(modal_total) modal FROM transactions
           WHERE store_id=? AND created_at>=? AND created_at<? GROUP BY d`,
          storeId,
          range.fromSec,
          range.toSec,
        ).map((x) => [x.d, x]),
      );
      const sumDebt = (sql: string, ...p: (string | number)[]) => get<{ n: number }>(db, sql, storeId, ...p)!.n;
      const saldoAwal =
        sumDebt("SELECT COALESCE(SUM(nominal),0) n FROM debts WHERE store_id=? AND tanggal_belanja<?", first) -
        sumDebt("SELECT COALESCE(SUM(nominal),0) n FROM debt_payments WHERE store_id=? AND tanggal_bayar<?", first);
      const nominal = sumDebt(
        "SELECT COALESCE(SUM(nominal),0) n FROM debts WHERE store_id=? AND tanggal_belanja>=? AND tanggal_belanja<=?",
        first,
        last,
      );
      const awal = sumDebt(
        "SELECT COALESCE(SUM(nominal),0) n FROM debt_payments WHERE store_id=? AND sumber='awal_kasir' AND tanggal_bayar>=? AND tanggal_bayar<=?",
        first,
        last,
      );
      const berutang = get<{ n: number }>(
        db,
        `SELECT COUNT(*) n FROM (
           SELECT d.customer_id, SUM(d.nominal) - COALESCE((
             SELECT SUM(p.nominal) FROM debt_payments p JOIN debts d2 ON d2.store_id=p.store_id AND d2.id=p.debt_id
             WHERE p.store_id=? AND d2.customer_id=d.customer_id AND p.tanggal_bayar<=?), 0) saldo
           FROM debts d WHERE d.store_id=? AND d.tanggal_belanja<=? GROUP BY d.customer_id HAVING saldo>0)`,
        storeId,
        last,
        storeId,
        last,
      )!.n;
      const paidByDay = new Map(
        all<{ d: string; n: number }>(
          db,
          "SELECT tanggal_bayar d, SUM(nominal) n FROM debt_payments WHERE store_id=? AND sumber='cicilan' AND tanggal_bayar>=? AND tanggal_bayar<=? GROUP BY d",
          storeId,
          first,
          last,
        ).map((x) => [x.d, x.n]),
      );
      const current = sumDebt("SELECT COALESCE(SUM(sisa),0) n FROM debts WHERE store_id=?");
      const rev = get<{ data_revision: number }>(db, "SELECT data_revision FROM stores WHERE id=?", storeId)!.data_revision;
      return { s, perDay, saldoAwal, nominal, awal, berutang, paidByDay, current, rev };
    });

    const days: unknown[] = [];
    for (let d = first; d <= last; d = addDays(d, 1)) {
      const x = out.perDay.get(d);
      days.push({
        tanggal: d,
        penjualan: x?.penjualan ?? 0,
        modal_barang_terjual: x?.modal ?? 0,
        laba_sederhana: (x?.penjualan ?? 0) - (x?.modal ?? 0),
        jumlah_transaksi: x?.n ?? 0,
        cicilan_diterima: out.paidByDay.get(d) ?? 0,
      });
    }
    send(req, res, 200, {
      bulan: month,
      timezone: deps.config.STORE_TIMEZONE,
      ringkasan: out.s,
      daily_breakdown: days,
      piutang: {
        saldo_awal: out.saldoAwal,
        nominal_tercatat: out.nominal,
        pembayaran_awal_utang: out.awal,
        cicilan_diterima: out.s.cicilan_diterima,
        saldo_akhir: out.saldoAwal + out.nominal - out.awal - out.s.cicilan_diterima,
        jumlah_pelanggan_berutang_akhir: out.berutang,
        saldo_saat_ini: out.current,
        saldo_saat_ini_as_of: iso(now()),
      },
      as_of: iso(now()),
      data_revision: out.rev,
    });
  });

  r.get("/reports/sales-trend", (req, res) => {
    const qs = parse(
      z.strictObject({
        days: z.coerce.number().int().min(1).max(31).default(6),
        end_date: dateStr.optional(),
      }),
      req.query,
    );
    const storeId = req.store!.id;
    const end = qs.end_date ?? localDate(now());
    const start = addDays(end, -(qs.days - 1));
    const rows = all<{ d: string; penjualan: number; n: number }>(
      db,
      `SELECT ${localDateSql("created_at")} d, SUM(total) penjualan, COUNT(*) n FROM transactions
       WHERE store_id=? AND created_at>=? AND created_at<? GROUP BY d`,
      storeId,
      dayStart(start),
      dayStart(addDays(end, 1)),
    );
    const byDay = new Map(rows.map((x) => [x.d, x]));
    const points = Array.from({ length: qs.days }, (_, i) => {
      const d = addDays(start, i);
      return { tanggal: d, penjualan: byDay.get(d)?.penjualan ?? 0, jumlah_transaksi: byDay.get(d)?.n ?? 0 };
    });
    send(req, res, 200, { timezone: deps.config.STORE_TIMEZONE, points, as_of: iso(now()) });
  });

  return r;
}
