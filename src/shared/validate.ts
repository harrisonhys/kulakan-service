import { z } from "zod";
import { AppError } from "./errors";
import { isValidDate, isValidMonth } from "./time";

const fmtPath = (path: PropertyKey[]) =>
  path.reduce<string>((acc, p) => (typeof p === "number" ? `${acc}[${p}]` : acc ? `${acc}.${String(p)}` : String(p)), "");

export function parse<T extends z.ZodType>(schema: T, data: unknown): z.infer<T> {
  const r = schema.safeParse(data ?? {});
  if (r.success) return r.data;
  const details = r.error.issues.flatMap((i) => {
    const base = fmtPath(i.path);
    if (i.code === "unrecognized_keys")
      return (i.keys as string[]).map((k) => ({ field: base ? `${base}.${k}` : k, message: "Field tidak dikenal." }));
    return [{ field: base, message: i.message }];
  });
  throw new AppError(400, "VALIDATION_ERROR", "Input tidak valid.", details);
}

export const dateStr = z.string().refine(isValidDate, "Format tanggal harus YYYY-MM-DD yang valid.");
export const monthStr = z.string().refine(isValidMonth, "Format bulan harus YYYY-MM.");
export const uuid = z.uuid();
export const rupiah = (max = 1_000_000_000) => z.number().int().min(0).max(max);
export const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
};
export const q100 = z.string().trim().max(100).optional();

export const paginate = (page: number, limit: number) => ({ limit, offset: (page - 1) * limit });
export const meta = (page: number, limit: number, total: number) => ({
  page,
  limit,
  total,
  total_pages: Math.ceil(total / limit),
});

/** Escapes LIKE wildcards so user input is matched literally (use with ESCAPE '\'). */
export const likeLiteral = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Normalises Indonesian numbers to E.164 (+62...). Returns null when invalid. */
export function normalizePhone(raw: string): string | null {
  let s = raw.trim().replace(/[\s\-().]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  if (!/^\d+$/.test(s)) return null;
  if (s.startsWith("0")) s = "62" + s.slice(1);
  else if (s.startsWith("8")) s = "62" + s;
  if (!s.startsWith("62")) return null;
  const national = s.slice(2);
  if (national.startsWith("0") || national.length < 8 || national.length > 13) return null;
  return `+${s}`;
}
export const phone = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const n = normalizePhone(v);
    if (!n) ctx.addIssue({ code: "custom", message: "Nomor HP tidak valid." });
    return n ?? "";
  });
