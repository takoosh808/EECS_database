const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { chromium } = require("playwright");
require("dotenv").config({ quiet: true });

const base = process.env.SYSTEM_TEST_BASE_URL || "http://localhost:3000";
const output = path.resolve("output/playwright/performance");
const sizes = (process.env.PERFORMANCE_SIZES || "100,1000,5000").split(",").map(Number);
const samples = Number(process.env.PERFORMANCE_LOAD_SAMPLES || 3);
const interactions = Number(process.env.PERFORMANCE_SEARCH_SAMPLES || 20);
// Provisional regression budgets, not formal product requirements.
const loadBudget = Number(process.env.PERFORMANCE_LOAD_BUDGET_MS || 5000);
const searchBudget = Number(process.env.PERFORMANCE_SEARCH_BUDGET_MS || 200);
const rows = [];
const failures = [];
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
const round = value => Math.round(value * 10) / 10;
const assetName = i => `Perf Asset ${String(i).padStart(6, "0")}`;

async function painted(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function load(page, fixture) {
  const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === "/api/assets/get");
  await page.goto(new URL("/home", base).href, { waitUntil: "domcontentloaded" });
  const response = await responsePromise;
  assert.equal(response.status(), 200, "Authenticated inventory API must succeed");
  const assets = await response.json();
  assert.ok(Array.isArray(assets), "Inventory API must return an array");
  if (fixture) assert.equal(assets.length, fixture.length);
  await page.waitForFunction(count => {
    const body = document.querySelector("tbody");
    if (!body) return false;
    if (count === 0) return body.textContent.includes("No assets match");
    return body.querySelectorAll("tr").length === count && !!body.querySelector("button");
  }, assets.length);
  await painted(page);
  return page.evaluate(count => {
    const api = performance.getEntriesByType("resource").find(entry => new URL(entry.name).pathname === "/api/assets/get");
    return {
      count,
      // Includes page navigation, JS execution, API delivery, React rendering,
      // and two animation frames. Does not wait for the persistent SSE stream.
      visibleMs: performance.now(),
      apiMs: api ? api.duration : null,
      longTaskMs: window.__perfLongTasks.reduce((sum, value) => sum + value, 0),
      domNodes: document.getElementsByTagName("*").length,
    };
  }, assets.length);
}

async function search(page, query, expectedCount) {
  await page.evaluate(expected => {
    window.__perfSearchExpected = expected;
    window.__perfSearchResult = null;
  }, expectedCount);
  await page.getByRole("searchbox").fill(query);
  await page.waitForFunction(() => window.__perfSearchResult !== null);
  return page.evaluate(() => window.__perfSearchResult);
}

async function measure(context, count) {
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const fixture = count === null ? null : Array.from({ length: count }, (_, i) => ({
    asset_id: `perf-${i}`, name: assetName(i), serial_number: `PERF-${i}`,
    location: "Performance Lab", description: "Browser performance fixture", image_url: null,
    is_deleted: false, is_checked_out: false, has_pending_requests: false,
  }));
  if (fixture) {
    // Only the two dashboard data responses are supplied. The real application
    // bundle, DOM, React state and search interactions still execute in Chromium.
    await page.route("**/api/assets/get", route => route.fulfill({ json: fixture }));
    await page.route("**/api/requests/active", route => route.fulfill({ json: [] }));
  }
  const loads = [];
  try {
    for (let i = 0; i < samples; i++) loads.push(await load(page, fixture));
    const searchTimes = [];
    if (fixture) {
      for (let i = 0; i < interactions; i++) {
        // Alternate narrowing to one row and restoring the entire inventory.
        searchTimes.push(await search(page, i % 2 === 0 ? assetName(count - 1) : "", i % 2 === 0 ? 1 : count));
      }
    }
    const result = {
      source: fixture ? "supplied browser fixture (DB excluded)" : "live API + database",
      assets: loads[0].count, loadSamples: samples,
      firstLoadMs: round(loads[0].visibleMs),
      loadMedianMs: round(percentile(loads.map(item => item.visibleMs), 0.5)),
      loadMaxMs: round(Math.max(...loads.map(item => item.visibleMs))),
      apiMedianMs: fixture ? null : round(percentile(loads.map(item => item.apiMs || 0), 0.5)),
      searchSamples: searchTimes.length,
      searchMedianMs: searchTimes.length ? round(percentile(searchTimes, 0.5)) : null,
      searchP95Ms: searchTimes.length ? round(percentile(searchTimes, 0.95)) : null,
      longTaskMaxTotalMs: round(Math.max(...loads.map(item => item.longTaskMs))),
      domNodes: loads.at(-1).domNodes,
    };
    rows.push(result);
    console.log(JSON.stringify(result));
    if (result.loadMedianMs > loadBudget) failures.push(`${result.assets} assets (${result.source}): load median ${result.loadMedianMs}ms exceeds ${loadBudget}ms`);
    if (result.searchP95Ms !== null && result.searchP95Ms > searchBudget) failures.push(`${count} assets: search p95 ${result.searchP95Ms}ms exceeds ${searchBudget}ms`);
  } finally {
    await page.close();
  }
}

async function main() {
  assert.ok(sizes.every(n => Number.isInteger(n) && n > 1), "PERFORMANCE_SIZES must contain integers greater than 1");
  assert.ok(Number.isInteger(samples) && samples >= 3, "Use at least 3 load samples");
  assert.ok(Number.isInteger(interactions) && interactions >= 20 && interactions % 2 === 0, "Use an even number of search samples, at least 20");
  assert.ok(process.env.SYSTEM_TEST_EMAIL && process.env.SYSTEM_TEST_PASSWORD, "Set SYSTEM_TEST_EMAIL and SYSTEM_TEST_PASSWORD in .env");
  await fs.mkdir(output, { recursive: true });
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  await context.addInitScript(() => {
    window.__perfLongTasks = [];
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) window.__perfLongTasks.push(entry.duration);
    }).observe({ type: "longtask", buffered: true });
    document.addEventListener("input", event => {
      if (!(event.target instanceof HTMLInputElement) || event.target.type !== "search") return;
      const start = performance.now();
      const check = () => {
        const body = document.querySelector("tbody");
        if (!body || body.querySelectorAll("tr").length !== window.__perfSearchExpected) {
          requestAnimationFrame(check);
          return;
        }
        // One further frame allows the matching React update to be painted.
        requestAnimationFrame(() => { window.__perfSearchResult = performance.now() - start; });
      };
      requestAnimationFrame(check);
    }, true);
  });
  try {
    // Perform the real UI login without writing session state or credentials to disk.
    const login = await context.newPage();
    await login.goto(new URL("/login", base).href);
    await login.getByLabel("Email", { exact: true }).fill(process.env.SYSTEM_TEST_EMAIL);
    await login.getByLabel("Password", { exact: true }).fill(process.env.SYSTEM_TEST_PASSWORD);
    const loginResponse = login.waitForResponse(response => new URL(response.url()).pathname === "/api/users/login");
    await login.getByRole("button", { name: "Sign in", exact: true }).click();
    assert.equal((await loginResponse).status(), 200, "Browser login must succeed");
    await login.waitForURL("**/home");
    await login.close();
    for (const size of [null, ...sizes]) {
      try { await measure(context, size); }
      catch (error) { failures.push(`${size === null ? "live" : size + " assets"}: ${error.message}`); }
    }
  } finally {
    const report = { timestamp: new Date().toISOString(), base, browser: browser.version(),
      buildLabel: process.env.PERFORMANCE_BUILD_LABEL || "unspecified (development timings include dev overhead)",
      viewport: "1440x900", budgets: { loadMedianMs: loadBudget, searchP95Ms: searchBudget },
      results: rows, failures,
    };
    await fs.writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2));
    await browser.close();
  }
  console.table(rows);
  console.log(`Report: ${path.join(output, "report.json")}`);
  if (failures.length) throw new Error(failures.join("\n"));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
