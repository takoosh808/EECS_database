import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as createRequest } from "../app/api/requests/route";
import { POST as approveRequest } from "../app/api/requests/approve/route";
import { POST as denyRequest } from "../app/api/requests/deny/route";
import { POST as returnRequest } from "../app/api/requests/return/route";
import pool from "../db/init/db_index";
import { broadcastEvent } from "../app/api/sse/route";

vi.mock("../db/init/db_index", () => ({ default: { query: vi.fn() } }));
vi.mock("../app/api/sse/route", () => ({ broadcastEvent: vi.fn() }));

function makeRequest(body: Record<string, unknown>, authUser?: string) {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (authUser) headers.set("Cookie", `auth_user=${authUser}`);
  return new NextRequest("http://localhost/api/requests", {
    method: "POST", headers, body: JSON.stringify(body),
  });
}

beforeEach(() => vi.resetAllMocks());

describe("create request route", () => {
  it("returns 400 when assetId is missing without querying the DB", async () => {
    const response = await createRequest(makeRequest({}));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "assetId is required" });
    expect(pool.query).not.toHaveBeenCalled();
  });

  it("stores a pending checkout with its reason, duration and due date", async () => {
    vi.mocked(pool.query)
      .mockResolvedValueOnce({ rows: [{ data_type: "uuid" }] } as never)
      // The real INSERT has no RETURNING clause, so Postgres returns no rows.
      .mockResolvedValueOnce({ rows: [] } as never);
    const response = await createRequest(makeRequest({
      assetId: "asset-456", requestReason: "Needed for instrumentation",
      checkoutLength: "1 Month", dueDate: "2027-01-01",
    }, "user-99"));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true });
    expect(pool.query).toHaveBeenNthCalledWith(2,
      expect.stringContaining("VALUES ($1, $2, 'PENDING', $3, $4, $5)"),
      ["asset-456", "user-99", "Needed for instrumentation", "1 Month", "2027-01-01"],
    );
    expect(pool.query).toHaveBeenCalledTimes(2);
    expect(broadcastEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "REQUEST_CREATED" }));
  });
});

const decisionBody = {
  requestId: "req-1", checkout_id: "req-1", user_id: "user-99", finalMessage: "Reviewed",
};

describe.each([
  ["approve", approveRequest, "ACTIVE", "APPROVE"],
  ["deny", denyRequest, "DENIED", "DENIED"],
] as const)("%s request route", (_, handler, status, event) => {
  it("rejects regular users before modifying any checkout", async () => {
    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [{ role: "user" }] } as never);
    const response = await handler(makeRequest(decisionBody, "user-1"));
    expect(response.status).toBe(403);
    expect(pool.query).toHaveBeenCalledTimes(1);
    expect(broadcastEvent).not.toHaveBeenCalled();
  });

  it("allows an admin to process a pending request and send a message", async () => {
    vi.mocked(pool.query)
      .mockResolvedValueOnce({ rows: [{ role: "admin" }] } as never)
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ checkout_status: "PENDING" }] } as never)
      .mockResolvedValueOnce({ rows: [] } as never)
      .mockResolvedValueOnce({ rows: [] } as never);
    const response = await handler(makeRequest(decisionBody, "admin-1"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(pool.query).toHaveBeenNthCalledWith(3, expect.stringContaining("UPDATE asset_checkout"), [status, "req-1"]);
    expect(pool.query).toHaveBeenNthCalledWith(4, expect.stringContaining("INSERT INTO asset_checkout_messages"), ["admin-1", "user-99", "Reviewed", "req-1"]);
    expect(broadcastEvent).toHaveBeenCalledWith({ type: event, requestId: "req-1" });
  });

  it("rejects an already processed request without updating it", async () => {
    vi.mocked(pool.query)
      .mockResolvedValueOnce({ rows: [{ role: "admin" }] } as never)
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ checkout_status: "ACTIVE" }] } as never);
    const response = await handler(makeRequest(decisionBody, "admin-1"));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "Request already processed" });
    expect(pool.query).toHaveBeenCalledTimes(2);
    expect(broadcastEvent).not.toHaveBeenCalled();
  });
});

// These acceptance checks intentionally expose the current return route bug:
// it contains checkout-creation code rather than return processing.
describe("return request route", () => {
  it("rejects a regular user attempting an admin return operation", async () => {
    vi.mocked(pool.query).mockResolvedValue({ rows: [{ role: "user" }] } as never);
    const response = await returnRequest(makeRequest(decisionBody, "user-1"));
    expect(response.status).toBe(403);
    expect(broadcastEvent).not.toHaveBeenCalled();
  });

  it("allows an admin to mark a checkout RETURNED", async () => {
    vi.mocked(pool.query)
      .mockResolvedValueOnce({ rows: [{ role: "admin" }] } as never)
      .mockResolvedValueOnce({ rowCount: 1, rows: [{ checkout_status: "ACTIVE" }] } as never)
      .mockResolvedValue({ rows: [] } as never);
    const response = await returnRequest(makeRequest(decisionBody, "admin-1"));
    expect(response.status).toBe(200);
    expect(pool.query).toHaveBeenCalledWith(expect.stringContaining("UPDATE asset_checkout"), ["RETURNED", "req-1"]);
    expect(broadcastEvent).toHaveBeenCalledWith({ type: "RETURNED", requestId: "req-1" });
  });
});
