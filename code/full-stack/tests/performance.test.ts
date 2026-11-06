import { performance } from "node:perf_hooks";
import { describe, expect, it, vi } from "vitest";
import { filterAssets } from "../app/home/page";
import { parseBarcode } from "../app/utils/barcode";
vi.mock("../app/components/DashboardShell", () => ({ default: () => null }));
vi.mock("../app/admin/components/BarcodeScanner", () => ({
  default: () => null,
}));
describe("Performance testing: local processing budgets (not server load)", () => {
  it("filters 50,000 assets within a provisional 1 second budget", () => {
    const assets = Array.from({ length: 50_000 }, (_, i) => ({
      id: String(i),
      name: `Asset ${i}`,
      location: "Lab",
      rentedOut: i % 2 === 0,
      rentedTo: null,
      rentedOutAt: null,
      checkoutLength: null,
      description: "",
    }));
    filterAssets(assets.slice(0, 100), "asset", true); // warm-up outside measurement
    const start = performance.now();
    const result = filterAssets(assets, "asset", true);
    const elapsed = performance.now() - start;
    expect(result).toHaveLength(25_000);
    expect(elapsed).toBeLessThan(1_000);
  });
  it("parses 10,000 barcodes within a provisional 1 second budget", () => {
    const start = performance.now();
    for (let i = 0; i < 10_000; i++)
      expect(parseBarcode(`S${i}|Scope|Lab|Description`)?.serialNumber).toBe(
        `S${i}`,
      );
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});
