# Browser performance tests

Run the app and database, and set SYSTEM_TEST_EMAIL and SYSTEM_TEST_PASSWORD in .env. No test inventory is written to the database.

Install the browser once:

```powershell
npx playwright install chromium
npm run test:performance
```

Alternatively, use an already installed Edge browser:

```powershell
$env:PLAYWRIGHT_CHANNEL = "msedge"
npm run test:performance
```

The test logs in through the real login page. It measures:

- Live dashboard loading using the current database: three navigations, inventory API duration, time until all inventory rows have rendered plus two animation frames, DOM node count, and total long-task duration during each load.
- UI scaling with 100, 1,000 and 5,000 supplied assets: real browser/app rendering, but intercepted inventory and active-checkout API responses. These scenarios exclude database performance and do not insert fixtures into the database.
- Search responsiveness: 20 alternating search/clear interactions per supplied inventory size. Each is timed in the browser from the input event until the expected number of rows renders and an additional animation frame passes. Reports median and p95 (nearest rank); this is a controlled input-to-paint proxy, not the standardized INP metric.

The live scenario does not assume a particular asset name or filter live records. Search scaling is measured only against known fixtures. Long-task totals are measured during navigation/rendering, not search. No tracing or saved authentication state is enabled, to avoid persisting credentials.

Results are written to output/playwright/performance/report.json. A run fails if any scenario fails or exceeds its provisional budget: 5,000ms median dashboard load or 200ms p95 search. These are proposed regression budgets, not agreed functional requirements. Load reports median/max over three samples rather than claiming a meaningful load p95 from three observations. The first measured navigation in each scenario is reported separately; this is not a guaranteed cold-cache run.

Use a production build for representative baseline measurements. `npm run dev` includes development/compilation overhead. Timings depend on the machine, browser and current server load. This is a single-user browser benchmark, not a concurrent-user or large-database load test. Large-database testing requires a separately seeded test database.

Optional environment settings:

- SYSTEM_TEST_BASE_URL (default http://localhost:3000)
- PLAYWRIGHT_CHANNEL (e.g. msedge; unset for Playwright Chromium)
- PERFORMANCE_SIZES (default 100,1000,5000)
- PERFORMANCE_LOAD_SAMPLES (default 3; minimum 3)
- PERFORMANCE_SEARCH_SAMPLES (default 20; even integer at least 20)
- PERFORMANCE_LOAD_BUDGET_MS (default 5000)
- PERFORMANCE_SEARCH_BUDGET_MS (default 200)
- PERFORMANCE_BUILD_LABEL (record how the app was started, e.g. next-start-production)

`npm run test:performance:unit` retains the original function microbenchmarks. `npm run test:all` also runs the browser benchmark, even if earlier suites fail.
