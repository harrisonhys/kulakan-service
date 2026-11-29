const levels = { debug: 10, info: 20, warn: 30, error: 40 } as const;
export type Level = keyof typeof levels;

export function createLogger(min: Level = "info") {
  const log = (level: Level, event: string, fields: Record<string, unknown> = {}) => {
    if (levels[level] < levels[min]) return;
    process.stdout.write(JSON.stringify({ time: new Date().toISOString(), level, event, ...fields }) + "\n");
  };
  return {
    debug: (e: string, f?: Record<string, unknown>) => log("debug", e, f),
    info: (e: string, f?: Record<string, unknown>) => log("info", e, f),
    warn: (e: string, f?: Record<string, unknown>) => log("warn", e, f),
    error: (e: string, f?: Record<string, unknown>) => log("error", e, f),
  };
}
export type Logger = ReturnType<typeof createLogger>;
