import { AppError } from "./errors";

export const MAX_QTY_MILLI = 1_000_000_000; // 1.000.000 unit
export const MAX_MONEY_UNIT = 1_000_000_000;
export const MAX_MONEY_TOTAL = 1_000_000_000_000;

/** Exact decimal -> milli-units. Returns null for non-finite, >3 decimals, exponent form or out of range. */
export function toMilli(n: unknown, { allowZero }: { allowZero: boolean }): number | null {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  const s = String(n);
  const m = /^(\d+)(?:\.(\d{1,3}))?$/.exec(s);
  if (!m) return null;
  const milli = Number(m[1]) * 1000 + Number((m[2] ?? "").padEnd(3, "0"));
  if (milli > MAX_QTY_MILLI || (!allowZero && milli === 0)) return null;
  return milli;
}

/** Parses quantity for a product kind. Kemasan must be whole units. */
export function qtyMilli(n: unknown, jenis: string, field: string, allowZero = false): number {
  const milli = toMilli(n, { allowZero });
  if (milli === null)
    throw new AppError(400, "VALIDATION_ERROR", "Jumlah tidak valid (maks 3 desimal, 0 sampai 1.000.000).", [{ field }]);
  if (jenis === "kemasan" && milli % 1000 !== 0)
    throw new AppError(400, "VALIDATION_ERROR", "Barang kemasan hanya boleh bilangan bulat.", [{ field }]);
  return milli;
}

/** floor((price * qtyMilli + 500) / 1000) using BigInt (half-up per line). */
export function lineAmount(price: number, qtyMilliValue: number): number {
  return Number((BigInt(price) * BigInt(qtyMilliValue) + 500n) / 1000n);
}

export const fromMilli = (milli: number) => milli / 1000;
export const stockMilli = (stok: number) => Math.round(stok * 1000);
