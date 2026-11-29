import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { all, get, run } from "../../infra/db";
import { daysBetween, iso } from "../../shared/time";

export type DebtRow = {
  id: string;
  store_id: string;
  customer_id: string;
  transaction_id: string | null;
  no_utang: string;
  nominal: number;
  sisa: number;
  tanggal_belanja: string;
  jatuh_tempo: string;
  catatan: string | null;
  created_at: number;
  customer_nama?: string;
  customer_no_hp?: string | null;
  no_transaksi?: string | null;
};

export type PaymentRow = {
  id: string;
  store_id: string;
  debt_id: string;
  nominal: number;
  tanggal_bayar: string;
  metode: string;
  sumber: string;
  catatan: string | null;
  created_at: number;
  no_utang?: string;
};

export type DebtStatus = "lunas" | "jatuh_tempo" | "belum_lunas";

/** lunas always wins when sisa = 0; open debts due today or earlier are jatuh_tempo. */
export const debtStatus = (sisa: number, jatuhTempo: string, today: string): DebtStatus =>
  sisa === 0 ? "lunas" : jatuhTempo <= today ? "jatuh_tempo" : "belum_lunas";

export const debtOut = (d: DebtRow, today: string) => ({
  id: d.id,
  no_utang: d.no_utang,
  customer: { id: d.customer_id, nama: d.customer_nama ?? null, no_hp: d.customer_no_hp ?? null },
  transaction_id: d.transaction_id,
  no_transaksi: d.no_transaksi ?? null,
  nominal: d.nominal,
  paid_total: d.nominal - d.sisa,
  sisa: d.sisa,
  tanggal_belanja: d.tanggal_belanja,
  jatuh_tempo: d.jatuh_tempo,
  status: debtStatus(d.sisa, d.jatuh_tempo, today),
  due_today: d.sisa > 0 && d.jatuh_tempo === today,
  days_until_due: daysBetween(today, d.jatuh_tempo),
  catatan: d.catatan,
  created_at: iso(d.created_at),
});

export const paymentOut = (p: PaymentRow) => ({
  id: p.id,
  debt_id: p.debt_id,
  ...(p.no_utang ? { no_utang: p.no_utang } : {}),
  nominal: p.nominal,
  tanggal_bayar: p.tanggal_bayar,
  metode: p.metode,
  sumber: p.sumber,
  catatan: p.catatan,
  created_at: iso(p.created_at),
});

export const DEBT_SELECT = `SELECT d.*, c.nama AS customer_nama, c.no_hp AS customer_no_hp, t.no_transaksi
  FROM debts d
  JOIN customers c ON c.store_id=d.store_id AND c.id=d.customer_id
  LEFT JOIN transactions t ON t.store_id=d.store_id AND t.id=d.transaction_id`;

export const findDebt = (db: Database, storeId: string, id: string) =>
  get<DebtRow>(db, `${DEBT_SELECT} WHERE d.store_id=? AND d.id=?`, storeId, id);

export const debtPayments = (db: Database, storeId: string, debtId: string, limit: number) =>
  all<PaymentRow>(
    db,
    "SELECT * FROM debt_payments WHERE store_id=? AND debt_id=? ORDER BY tanggal_bayar DESC, created_at DESC, id DESC LIMIT ?",
    storeId,
    debtId,
    limit,
  );

/** Next gapless-per-day document number (TRX/UTG) using the counter table, never COUNT()+1. */
export function nextDocNumber(db: Database, storeId: string, jenis: "TRX" | "UTG", date: string): string {
  const row = get<{ last_value: number }>(
    db,
    `INSERT INTO document_counters (store_id, jenis, tanggal, last_value) VALUES (?,?,?,1)
     ON CONFLICT(store_id, jenis, tanggal) DO UPDATE SET last_value = last_value + 1 RETURNING last_value`,
    storeId,
    jenis,
    date,
  )!;
  return `${jenis}-${storeId}-${date.replaceAll("-", "")}-${String(row.last_value).padStart(3, "0")}`;
}

export function insertDebt(
  db: Database,
  p: {
    storeId: string;
    customerId: string;
    transactionId: string | null;
    nominal: number;
    initialPaid: number;
    tanggalBelanja: string;
    jatuhTempo: string;
    catatan: string | null;
    now: number;
  },
): string {
  const id = randomUUID();
  run(
    db,
    `INSERT INTO debts (id, store_id, customer_id, transaction_id, no_utang, nominal, sisa, tanggal_belanja, jatuh_tempo, catatan, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    id,
    p.storeId,
    p.customerId,
    p.transactionId,
    nextDocNumber(db, p.storeId, "UTG", p.tanggalBelanja),
    p.nominal,
    p.nominal - p.initialPaid,
    p.tanggalBelanja,
    p.jatuhTempo,
    p.catatan,
    p.now,
  );
  if (p.initialPaid > 0)
    run(
      db,
      `INSERT INTO debt_payments (id, store_id, debt_id, nominal, tanggal_bayar, metode, sumber, catatan, created_at)
       VALUES (?,?,?,?,?,'tunai','awal_kasir',NULL,?)`,
      randomUUID(),
      p.storeId,
      id,
      p.initialPaid,
      p.tanggalBelanja,
      p.now,
    );
  return id;
}
