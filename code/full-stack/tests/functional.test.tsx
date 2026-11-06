// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import React from "react";
import Home from "../app/home/page";
import Login from "../app/login/page";
import Sidebar from "../app/components/AppSidebar";
import CreateAsset from "../app/admin/components/CreateAsset";
const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh: vi.fn() }),
  usePathname: () => "/home",
}));
vi.mock("../app/components/DashboardShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../app/admin/components/BarcodeScanner", () => ({
  default: ({ onDetect }: { onDetect: (raw: string) => void }) => (
    <button onClick={() => onDetect("S9|Scanned scope|Lab|Description")}>
      Simulate scan
    </button>
  ),
}));
const inventory = [
  { asset_id: "a1", name: "Scope", location: "Lab A", serial_number: "S1" },
  { asset_id: "a2", name: "Laptop", location: "Lab B", serial_number: "S2" },
];
beforeEach(() => {
  localStorage.clear();
  push.mockReset();
  vi.stubGlobal(
    "EventSource",
    class {
      close() {}
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url === "/api/assets/get"
          ? inventory
          : url === "/api/requests/active"
            ? [{ asset_id: "a2", user_name: "Alice" }]
            : { ok: true, user: { role: "user" } },
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
describe("Functional testing: requirements acceptance", () => {
  it("FR-01: login stores privileges and navigates home", async () => {
    render(<Login />);
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "user@wsu.edu" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "password123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/home"));
    expect(localStorage.getItem("userRole")).toBe("user");
  });
  it("FR-02: combines search and availability filter", async () => {
    render(<Home />);
    await screen.findByText("Scope");
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "lab b" },
    });
    expect(screen.queryByText("Scope")).toBeNull();
    expect(screen.getByText("Laptop")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(screen.getByLabelText("Show only rented-out assets"));
    expect(screen.getByText("Laptop")).toBeTruthy();
  });
  it("FR-03: submits an available asset request with reason and duration", async () => {
    render(<Home />);
    await screen.findByText("Scope");
    fireEvent.click(screen.getByRole("button", { name: "Request Asset" }));
    fireEvent.change(screen.getByLabelText("Checkout Length"), {
      target: { value: "1 Month" },
    });
    fireEvent.change(screen.getByLabelText("Reason For Request"), {
      target: { value: "Research" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit Request" }));
    await screen.findByText("Request submitted successfully.");
    expect(fetch).toHaveBeenCalledWith(
      "/api/requests",
      expect.objectContaining({
        method: "POST",
        body: expect.stringContaining('"assetId":"a1"'),
      }),
    );
  });
  it("FR-03: blocks requesting an asset that is already checked out", async () => {
    render(<Home />);
    await screen.findByText("Laptop");
    const unavailable = screen.getByRole("button", { name: "Unavailable" }) as HTMLButtonElement;
    expect(unavailable.disabled).toBe(true);
    fireEvent.click(unavailable);
    expect(screen.queryByRole("button", { name: "Submit Request" })).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([url, options]) =>
      url === "/api/requests" && options?.method === "POST",
    )).toBe(false);
  });
  it("FR-08: provides user navigation and admin navigation for admins", () => {
    localStorage.setItem("userRole", "admin");
    render(<Sidebar />);
    for (const [name, href] of [
      ["Home", "/home"],
      ["My Assets", "/my-assets"],
      ["My Requests", "/my-requests"],
      ["Settings", "/settings"],
      ["Admin", "/admin"],
    ]) {
      expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(
        href,
      );
    }
  });
  // FR-04/05 are covered by integration tests; FR-06 by live system tests.
  // FR-07 authorization checks are covered by integration and system tests.
  // Physical scanner/camera acceptance still requires hardware.
});

describe("FR-09: admin barcode entry", () => {
  it("populates the asset form from a scanner detection", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => [],
    } as unknown as Response);
    render(<CreateAsset assets={[]} onClose={vi.fn()} onCreate={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Scan" }));
    fireEvent.click(screen.getByRole("button", { name: "Simulate scan" }));
    expect(
      (screen.getByPlaceholderText("Enter asset name") as HTMLInputElement)
        .value,
    ).toBe("Scanned scope");
    expect(
      (
        screen.getByPlaceholderText(
          "Scan or enter barcode / serial number",
        ) as HTMLInputElement
      ).value,
    ).toBe("S9");
  });
});
