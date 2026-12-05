// =====================================================================
// Runs the Railway CLI for Infrastructure as Code on any platform.
//
// Why this wrapper exists:
//   `railway/iac` validates the CLI version by running
//   execFileSync(process.env._ || "railway", ["--version"]). On Windows
//   `_` is unset and the npm shim is `railway.cmd`, which execFileSync
//   cannot launch (it needs an .exe, or a shell). The call throws and the
//   SDK reports "requires Railway CLI 5.42.1 or newer" even when the
//   installed CLI is new enough — a false negative.
//
//   Pointing `_` at the real railway.exe makes the check succeed on
//   Windows without changing anything on macOS/Linux.
//
// Usage: node scripts/railway-iac.mjs plan|apply [extra args]
// =====================================================================

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

const subcommand = process.argv[2];
if (subcommand !== "plan" && subcommand !== "apply") {
  console.error("Usage: node scripts/railway-iac.mjs plan|apply [extra args]");
  process.exit(64);
}

const nodeDir = dirname(process.execPath);
const exeName = process.platform === "win32" ? "railway.exe" : "railway";

const candidates = [
  process.env.RAILWAY_BIN,
  // Global npm prefix on this machine (C:\Program Files\nodejs\node_modules\...)
  join(nodeDir, "node_modules", "@railway", "cli", "bin", exeName),
  // npm on Windows also shims into %APPDATA%\npm
  process.env.APPDATA ? join(process.env.APPDATA, "npm", "node_modules", "@railway", "cli", "bin", exeName) : undefined,
].filter(Boolean);

const resolved = candidates.find((candidate) => existsSync(candidate));
const bin = resolved ?? "railway";

const env = { ...process.env };
if (resolved) {
  // The exact hook the SDK reads.
  env._ = resolved;
}

const result = spawnSync(bin, ["config", subcommand, ...process.argv.slice(3)], {
  stdio: "inherit",
  env,
  // A bare "railway" on Windows is a .cmd and needs a shell.
  shell: !resolved && process.platform === "win32",
});

if (result.error) {
  console.error(`Could not run the Railway CLI: ${result.error.message}`);
  console.error("Install it with: npm install -g @railway/cli");
  process.exit(1);
}

process.exit(result.status ?? 1);
