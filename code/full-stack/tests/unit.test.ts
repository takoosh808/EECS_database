import { describe, expect, it, vi } from "vitest";
import { parseBarcode } from "../app/utils/barcode";
import { filterAssets } from "../app/home/page";
import type { AssetRow } from "../app/types";
vi.mock("../app/components/DashboardShell", () => ({ default: () => null }));
vi.mock("../app/admin/components/BarcodeScanner", () => ({
  default: () => null,
}));
const assets: AssetRow[] = [
  {
    id: "1",
    name: "Scope",
    location: "Lab A",
    rentedOut: false,
    rentedTo: null,
    rentedOutAt: null,
    checkoutLength: null,
    description: "",
  },
  {
    id: "2",
    name: "Laptop",
    location: "Lab B",
    rentedOut: true,
    rentedTo: "Alice",
    rentedOutAt: null,
    checkoutLength: null,
    description: "",
  },
];
describe("Unit testing: search and barcode rules", () => {
  it.each(["", " ", "|name"])("rejects barcode without serial: %j", (raw) =>
    expect(parseBarcode(raw)).toBeNull(),
  );
  it("keeps description segments and omits empty optional fields", () => {
    expect(parseBarcode(" S-1 | | Lab | first | second ")).toEqual({
      serialNumber: "S-1",
      location: "Lab",
      description: "first | second",
    });
  });
  it.each([
    [" scope ", false, ["1"]],
    ["LAB B", false, ["2"]],
    ["alice", true, ["2"]],
    ["scope", true, []],
    ["", false, ["1", "2"]],
  ] as const)("filters %j with rented=%j", (query, rented, ids) => {
    expect(filterAssets(assets, query, rented).map((a) => a.id)).toEqual(ids);
  });
  it("does not mutate the inventory", () => {
    const original = structuredClone(assets);
    filterAssets(assets, "alice", true);
    expect(assets).toEqual(original);
  });
});
