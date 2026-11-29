import init from "../../../migrations/0001_init.sql" with { type: "text" };

// Embedded registry so the compiled executable needs no migration files on disk.
export const migrations: { version: number; sql: string }[] = [{ version: 1, sql: init }];
