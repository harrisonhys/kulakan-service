import { z } from "zod";
import { AppError } from "../../shared/errors";

const meSchema = z.object({
  data: z.object({
    user: z.object({
      id: z.string().min(1),
      email: z.string().nullable().optional(),
      name: z.string().nullable().optional(),
    }),
  }),
});

export type AuthUser = { id: string; email: string | null; name: string | null };

export interface AuthClient {
  verify(bearerToken: string, requestId: string): Promise<AuthUser>;
  ping(): Promise<boolean>;
}

const unavailable = (retryAfter?: string | null) =>
  new AppError(
    503,
    "AUTH_SERVICE_UNAVAILABLE",
    "Layanan autentikasi tidak tersedia. Coba lagi.",
    undefined,
    retryAfter && /^\d{1,5}$/.test(retryAfter) ? { "Retry-After": retryAfter } : undefined,
  );

export function createAuthClient(baseUrl: string, timeoutMs: number): AuthClient {
  const origin = new URL(baseUrl).origin;
  return {
    async verify(token, requestId) {
      let res: Response;
      try {
        res = await fetch(`${origin}/api/v1/auth/me`, {
          headers: { Authorization: `Bearer ${token}`, "X-Request-ID": requestId },
          redirect: "error", // never forward Authorization to another host
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw unavailable();
      }

      if (res.status === 200) {
        const parsed = meSchema.safeParse(await res.json().catch(() => null));
        if (!parsed.success) throw unavailable();
        const u = parsed.data.data.user;
        return { id: u.id, email: u.email ?? null, name: u.name ?? null };
      }
      if (res.status === 401) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        if (body?.error?.code === "ACCESS_TOKEN_EXPIRED")
          throw new AppError(401, "ACCESS_TOKEN_EXPIRED", "Access token kedaluwarsa.");
        throw new AppError(401, "UNAUTHENTICATED", "Autentikasi diperlukan.");
      }
      if (res.status === 403) {
        const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
        if (body?.error?.code === "ACCOUNT_DISABLED")
          throw new AppError(403, "ACCOUNT_DISABLED", "Akun tidak aktif.");
      }
      throw unavailable(res.status === 429 ? res.headers.get("Retry-After") : null);
    },

    async ping() {
      try {
        const res = await fetch(`${origin}/api/v1/health/ready`, {
          redirect: "error",
          signal: AbortSignal.timeout(Math.min(timeoutMs, 1000)),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
  };
}
