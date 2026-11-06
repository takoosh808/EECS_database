import { beforeAll, describe, expect, it } from "vitest";
import "dotenv/config";

// Live HTTP tests. Uses SYSTEM_TEST_EMAIL/PASSWORD for an existing admin.
// Creates uniquely named test assets/checkouts; run against a test database.
const base = process.env.SYSTEM_TEST_BASE_URL ?? "http://localhost:3000";
let adminCookie: string;
let adminId: string;
type Checkout = { checkout_id: string; asset: string; user_id?: string; checkout_status: string };

async function call(path: string, body?: unknown, cookie?: string) {
  const headers = new Headers();
  if (cookie) headers.set("Cookie", cookie);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  return fetch(new URL(path, base), {
    method: body === undefined ? "GET" : "POST", headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000), redirect: "manual",
  });
}

async function expectStatus(response: Response, status: number, action: string) {
  expect(response.status, `${action}: expected HTTP ${status}, received ${response.status}`).toBe(status);
}

async function list(path: string): Promise<Checkout[]> {
  const response = await call(path, undefined, adminCookie);
  await expectStatus(response, 200, `Read ${path}`);
  const rows = await response.json();
  expect(Array.isArray(rows)).toBe(true);
  return rows;
}

async function createPending() {
  const assetId = crypto.randomUUID();
  const name = `System Test Asset ${assetId}`;
  const assetResponse = await call("/api/assets/edit/add", {
    asset_id: assetId, name, serial_number: `SYS-${assetId}`, category_ids: [],
    location: "System Test Lab",
  }, adminCookie);
  await expectStatus(assetResponse, 201, "Create test asset as admin");
  const response = await call("/api/requests", {
    assetId, requestReason: "System lifecycle test", checkoutLength: "1 Month",
    dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
  }, adminCookie);
  await expectStatus(response, 200, "Create checkout request");
  expect(await response.json()).toMatchObject({ success: true });
  // Discover the persisted checkout via its unique asset name. The current
  // create endpoint does not return a checkout ID; do not fabricate one.
  const matches = (await list("/api/requests")).filter(row => row.asset === name && row.user_id === adminId);
  expect(matches, "New checkout must be persisted as PENDING").toHaveLength(1);
  expect(matches[0].checkout_status).toBe("PENDING");
  expect(matches[0].checkout_id).toEqual(expect.any(String));
  return matches[0].checkout_id;
}

function decision(checkoutId: string) {
  return { requestId: checkoutId, checkout_id: checkoutId, user_id: adminId, finalMessage: "System test decision" };
}

describe("full asset request lifecycle (system test)", () => {
  beforeAll(async () => {
    const email = process.env.SYSTEM_TEST_EMAIL;
    const password = process.env.SYSTEM_TEST_PASSWORD;
    if (!email || !password) throw new Error("Set SYSTEM_TEST_EMAIL and SYSTEM_TEST_PASSWORD for an admin test account.");
    // Login itself verifies server and DB readiness; do not poll a protected
    // inventory endpoint anonymously and mistake HTTP 401 for downtime.
    const response = await call("/api/users/login", { email, password });
    await expectStatus(response, 200, "Login for lifecycle tests");
    const session = response.headers.getSetCookie().find(cookie => cookie.startsWith("auth_user="));
    expect(session, "Login must issue a session cookie").toBeTruthy();
    adminCookie = session!.split(";")[0];
    const profileResponse = await call("/api/users/me", undefined, adminCookie);
    await expectStatus(profileResponse, 200, "Verify authenticated session");
    const profile = await profileResponse.json();
    expect(profile.role, "Lifecycle fixtures require an admin account").toBe("admin");
    adminId = profile.id;
    expect(adminId).toEqual(expect.any(String));
  });

  it.each(["approve", "deny", "return"])("rejects %s with an unknown account", async action => {
    const response = await call(`/api/requests/${action}`, decision(crypto.randomUUID()), `auth_user=${crypto.randomUUID()}`);
    await expectStatus(response, 403, `Deny unauthorized ${action}`);
  });

  it("creates, approves, and returns a request end to end", async () => {
    const id = await createPending();
    await expectStatus(await call("/api/requests/approve", decision(id), adminCookie), 200, "Approve pending checkout");
    expect((await list("/api/requests/active")).find(row => row.checkout_id === id)?.checkout_status).toBe("ACTIVE");
    await expectStatus(await call("/api/requests/return", { checkout_id: id }, adminCookie), 200, "Return active checkout as admin");
    expect((await list("/api/requests/inactive")).find(row => row.checkout_id === id)?.checkout_status).toBe("RETURNED");
  });

  it("creates and denies a request end to end", async () => {
    const id = await createPending();
    await expectStatus(await call("/api/requests/deny", decision(id), adminCookie), 200, "Deny pending checkout");
    expect((await list("/api/requests/inactive")).find(row => row.checkout_id === id)?.checkout_status).toBe("DENIED");
  });
});
