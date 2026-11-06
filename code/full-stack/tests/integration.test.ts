import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST as add } from "../app/api/assets/edit/add/route";
import { POST as edit } from "../app/api/assets/edit/change/route";
import { POST as requestAsset } from "../app/api/requests/route";
import { broadcastEvent } from "../app/api/sse/route";
import pool from "../db/init/db_index";
vi.mock("../db/init/db_index", () => ({
  default: { query: vi.fn(), connect: vi.fn() },
}));
vi.mock("../app/api/sse/route", () => ({ broadcastEvent: vi.fn() }));
const client = { query: vi.fn(), release: vi.fn() };
const asset = {
  asset_id: "asset-1",
  name: "Scope",
  serial_number: "S-1",
  category_ids: ["cat-1"],
};
const req = (body: unknown, userId = "user-1") =>
  new NextRequest("http://localhost/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: `auth_user=${userId}` },
    body: JSON.stringify(body),
  });
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(pool.connect).mockResolvedValue(client as never);
  client.query.mockResolvedValue({ rows: [asset] });
});
afterEach(() => vi.restoreAllMocks());
describe("Integration testing: handlers, transactions and events (mocked DB boundary)", () => {
  it.each([
    ["create", add, "INSERT INTO assets"],
    ["edit", edit, "UPDATE assets"],
  ] as const)(
    "FR-04/05: %s commits asset and category writes",
    async (_, handler, sql) => {
      vi.mocked(pool.query).mockResolvedValueOnce({ rows: [{ role: "admin" }] } as never);
      const response = await handler(req(asset, "admin-1"));
      expect(response.status).toBe(201);
      expect(pool.query).toHaveBeenCalledWith(
        "SELECT role FROM users WHERE user_id::text = $1",
        ["admin-1"],
      );
      expect(await response.json()).toEqual(asset);
      expect(client.query).toHaveBeenNthCalledWith(1, "BEGIN");
      expect(client.query).toHaveBeenCalledWith(expect.stringContaining(sql), [
        "asset-1",
        "Scope",
        null,
        null,
        null,
        "S-1",
      ]);
      expect(client.query).toHaveBeenCalledWith(
        expect.stringContaining("INSERT INTO asset_categories"),
        ["asset-1", "cat-1"],
      );
      expect(client.query).toHaveBeenLastCalledWith("COMMIT");
      expect(client.release).toHaveBeenCalledOnce();
    },
  );
  it("rolls back and releases the connection when a category write fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(pool.query).mockResolvedValueOnce({ rows: [{ role: "admin" }] } as never);
    client.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [asset] })
      .mockRejectedValueOnce(new Error("category constraint"));
    expect((await add(req(asset, "admin-1"))).status).toBe(500);
    expect(client.query).toHaveBeenLastCalledWith("ROLLBACK");
    expect(client.query).not.toHaveBeenCalledWith("COMMIT");
    expect(client.release).toHaveBeenCalledOnce();
  });
  it("FR-03: links checkout data to the authenticated account and publishes an event", async () => {
    vi.mocked(pool.query)
      .mockResolvedValueOnce({ rows: [{ data_type: "uuid" }] } as never)
      .mockResolvedValueOnce({ rows: [] } as never);
    const response = await requestAsset(
      req({
        assetId: "asset-1",
        requestReason: "Research",
        checkoutLength: "1 Month",
        dueDate: "2027-01-01",
      }),
    );
    expect(response.status).toBe(200);
    expect(pool.query).toHaveBeenLastCalledWith(
      expect.stringContaining("INSERT INTO asset_checkout"),
      ["asset-1", "user-1", "Research", "1 Month", "2027-01-01"],
    );
    expect(broadcastEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "REQUEST_CREATED" }),
    );
  });
});

describe("FR-07: admin privileges", () => {
  it.each([
    ["create", add],
    ["edit", edit],
  ] as const)("rejects unauthenticated asset %s", async (_, handler) => {
    const anonymous = new NextRequest("http://localhost/api", {
      method: "POST",
      body: JSON.stringify(asset),
    });
    expect((await handler(anonymous)).status).toBe(401);
    expect(pool.query).not.toHaveBeenCalled();
    expect(pool.connect).not.toHaveBeenCalled();
    expect(client.query).not.toHaveBeenCalled();
  });

  it.each([["create", add], ["edit", edit]] as const)(
    "rejects asset %s by a regular user",
    async (_, handler) => {
      vi.mocked(pool.query).mockResolvedValueOnce({ rows: [{ role: "user" }] } as never);
      expect((await handler(req(asset))).status).toBe(403);
      expect(pool.query).toHaveBeenCalledWith(
        "SELECT role FROM users WHERE user_id::text = $1", ["user-1"],
      );
      expect(pool.connect).not.toHaveBeenCalled();
      expect(client.query).not.toHaveBeenCalled();
    },
  );

  it.each([["create", add], ["edit", edit]] as const)(
    "rejects asset %s by an unknown account",
    async (_, handler) => {
      vi.mocked(pool.query).mockResolvedValueOnce({ rows: [] } as never);
      expect((await handler(req(asset, "unknown-user"))).status).toBe(401);
      expect(pool.connect).not.toHaveBeenCalled();
      expect(client.query).not.toHaveBeenCalled();
    },
  );

  it.each([["create", add], ["edit", edit]] as const)(
    "blocks asset %s when authorization lookup fails",
    async (_, handler) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      vi.mocked(pool.query).mockRejectedValueOnce(new Error("Database unavailable"));
      expect((await handler(req(asset, "admin-1"))).status).toBe(503);
      expect(pool.connect).not.toHaveBeenCalled();
      expect(client.query).not.toHaveBeenCalled();
    },
  );
});
