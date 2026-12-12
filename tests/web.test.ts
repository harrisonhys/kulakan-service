import { describe, expect, test } from "bun:test";
import { setup } from "./helpers";

describe("web", () => {
  test("serves the page and public Google configuration", async () => {
    const t = setup({ GOOGLE_WEB_CLIENT_ID: "example.apps.googleusercontent.com" });
    try {
      const origin = t.url.replace(/\/api\/v1$/, "");
      const page = await fetch(origin);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("Profil & Laporan");
      const config = await fetch(`${origin}/web/config`);
      expect(((await config.json()) as { googleClientId: string }).googleClientId).toBe("example.apps.googleusercontent.com");
      const badLogin = await fetch(`${origin}/web/auth/google`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id_token: "" }) });
      expect(badLogin.status).toBe(400);
    } finally { t.close(); t.db.close(); }
  });
});
