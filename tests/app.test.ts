import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { migrate, openDatabase } from "../src/infra/db";
import { AppError } from "../src/shared/errors";
import type { AuthClient } from "../src/infra/auth";

const config = loadConfig({ AUTH_BASE_URL: "http://auth.test", AUTH_ISSUER_ID: "t", NODE_ENV: "test" });
const silent = { debug() {}, info() {}, warn() {}, error() {} };

function server(auth: Partial<AuthClient> = {}) {
  const db = openDatabase(":memory:");
  migrate(db);
  const app = createApp({
    config,
    db,
    log: silent,
    auth: {
      verify: async (t) => {
        if (t !== "good") throw new AppError(401, "UNAUTHENTICATED", "x");
        return { id: "u1", email: null, name: null };
      },
      ping: async () => true,
      ...auth,
    },
  });
  const s = app.listen(0);
  return { s, url: `http://127.0.0.1:${(s.address() as { port: number }).port}` };
}

describe("app", () => {
  test("health live and ready", async () => {
    const { s, url } = server();
    expect((await fetch(`${url}/health/live`)).status).toBe(200);
    const r = (await (await fetch(`${url}/health/ready`)).json()) as any;
    expect(r.data).toMatchObject({ database: true, auth: true });
    s.close();
  });

  test("docs are public", async () => {
    const { s, url } = server();
    expect((await fetch(`${url}/docs`)).status).toBe(200);
    expect((await fetch(`${url}/docs/init.js`)).status).toBe(200);
    const spec = (await (await fetch(`${url}/docs/openapi.json`)).json()) as any;
    expect(spec.openapi).toBe("3.0.3");
    s.close();
  });

  test("rejects missing bearer with error envelope", async () => {
    const { s, url } = server();
    const res = await fetch(`${url}/api/v1/me`);
    const body = (await res.json()) as any;
    expect(res.status).toBe(401);
    expect(body.error.code).toBe("UNAUTHENTICATED");
    expect(body.request_id).toBeString();
    expect(res.headers.get("cache-control")).toBe("no-store");
    s.close();
  });

  test("authenticated user without store gets STORE_SETUP_REQUIRED on business routes", async () => {
    const { s, url } = server();
    const res = await fetch(`${url}/api/v1/nope`, { headers: { Authorization: "Bearer good" } });
    expect(res.status).toBe(409);
    s.close();
  });

  test("auth outage maps to 503", async () => {
    const { s, url } = server({
      verify: async () => {
        throw new AppError(503, "AUTH_SERVICE_UNAVAILABLE", "x");
      },
    });
    const res = await fetch(`${url}/api/v1/me`, { headers: { Authorization: "Bearer good" } });
    expect(res.status).toBe(503);
    s.close();
  });
});

describe("config", () => {
  test("fails without AUTH_BASE_URL", () => {
    expect(() => loadConfig({ AUTH_ISSUER_ID: "x" })).toThrow(/AUTH_BASE_URL/);
  });
});
