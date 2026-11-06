import { describe, expect, it } from "vitest";
import "dotenv/config";
// Live HTTP checks (login creates a session; inventory checks do not write data).
// Set SYSTEM_TEST_EMAIL and SYSTEM_TEST_PASSWORD for an existing test account.
// Start an isolated app + database, then run:
// npm run test:system
// Override SYSTEM_TEST_BASE_URL for another test deployment. No DB or HTTP mocks.
const base = process.env.SYSTEM_TEST_BASE_URL ?? "http://localhost:3000";
const get = (path: string, cookie?: string) =>
  fetch(new URL(path, base), {
    headers: cookie ? { Cookie: cookie } : undefined,
    signal: AbortSignal.timeout(15_000),
    redirect: "manual",
  });

async function login(): Promise<string> {
  const email = process.env.SYSTEM_TEST_EMAIL;
  const password = process.env.SYSTEM_TEST_PASSWORD;
  if (!email || !password) {
    throw new Error("Set SYSTEM_TEST_EMAIL and SYSTEM_TEST_PASSWORD to run authenticated system tests.");
  }
  const response = await fetch(new URL("/api/users/login", base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(15_000),
    redirect: "manual",
  });
  expect(response.status, "Test account login must succeed").toBe(200);
  const body = await response.json();
  expect(body.ok).toBe(true);
  const cookies = response.headers.getSetCookie();
  const session = cookies.find(cookie => cookie.startsWith("auth_user="));
  expect(session, "Login must set an authentication cookie").toBeTruthy();
  return session!.split(";")[0];
}
describe("System testing: live application and database", () => {
  it("FR-06: serves the login page over HTTP", async () => {
    const response = await get("/login");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(await response.text()).toContain("User Login");
  });
  it("FR-05: loads inventory from the real database", async () => {
    const cookie = await login();
    const profile = await get("/api/users/me", cookie);
    expect(profile.status, "Session must authenticate subsequent requests").toBe(200);
    expect(await profile.json()).toEqual(expect.objectContaining({ email: process.env.SYSTEM_TEST_EMAIL!.trim().toLowerCase() }));
    const response = await get("/api/assets/get", cookie);
    expect(response.status).toBe(200);
    const assets = await response.json();
    expect(Array.isArray(assets)).toBe(true);
    for (const asset of assets)
      expect(asset).toEqual(
        expect.objectContaining({
          asset_id: expect.any(String),
          name: expect.any(String),
          serial_number: expect.any(String),
        }),
      );
  });
  it("FR-07: refuses unauthenticated profile and deleted inventory access", async () => {
    expect((await get("/api/users/me")).status).toBe(401);
    expect((await get("/api/assets/get?deleted=true")).status).toBe(401);
  });
});
