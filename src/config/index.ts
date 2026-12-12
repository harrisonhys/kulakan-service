import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.string().min(1).default("0.0.0.0"),
  DATABASE_PATH: z.string().min(1).default("./data/kulakan.sqlite"),
  AUTH_BASE_URL: z
    .string()
    .url()
    .refine((v) => /^https?:$/.test(new URL(v).protocol), "must be http(s)"),
  AUTH_ISSUER_ID: z.string().min(1),
  GOOGLE_WEB_CLIENT_ID: z.string().min(1).optional(),
  AUTH_TIMEOUT_MS: z.coerce.number().int().min(100).max(10000).default(2000),
  STORE_TIMEZONE: z.literal("Asia/Jakarta").default("Asia/Jakarta"),
  BODY_LIMIT_KIB: z.coerce.number().int().min(1).default(256),
  BUSINESS_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  PRE_AUTH_IP_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(300),
  BACKUP_DIR: z.string().min(1).optional(),
  BACKUP_SIGNING_KEY: z.string().min(32).optional(),
  BACKUP_KEY_ID: z.string().min(1).max(64).optional(),
  BACKUP_RETENTION_DAYS: z.coerce.number().int().min(1).default(7),
  BACKUP_MAX_SIZE_MIB: z.coerce.number().int().min(1).default(25),
  TRUST_PROXY: z.string().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

export type Config = z.infer<typeof schema>;

const backupVars = ["BACKUP_DIR", "BACKUP_SIGNING_KEY", "BACKUP_KEY_ID"] as const;

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ""));
  const parsed = schema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const set = backupVars.filter((k) => parsed.data[k]);
  if (set.length && set.length < backupVars.length)
    throw new Error(`Invalid configuration: ${backupVars.join(", ")} must be set together`);
  return parsed.data;
}
