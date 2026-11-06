const { spawnSync } = require("node:child_process");
const path = require("node:path");

const vitest = path.join(path.dirname(require.resolve("vitest/package.json")), "vitest.mjs");
let failed = false;

for (const args of [
  [vitest, "run"],
  [vitest, "run", "--config", "vitest.system.config.ts"],
  [path.resolve(__dirname, "performance/browser.cjs")],
]) {
  const result = spawnSync(process.execPath, args, {
    cwd: path.resolve(__dirname, ".."),
    stdio: "inherit",
  });
  if (result.error) console.error(result.error.message);
  if (result.status !== 0) failed = true;
}

process.exitCode = failed ? 1 : 0;
