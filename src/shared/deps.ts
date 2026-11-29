import type { Database } from "bun:sqlite";
import type { Config } from "../config";
import type { AuthClient } from "../infra/auth";
import type { Logger } from "./logger";

export type Deps = {
  config: Config;
  db: Database;
  auth: AuthClient;
  log: Logger;
  /** Current time in ms; injectable for tests. */
  now: () => number;
};
