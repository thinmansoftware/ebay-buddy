// Smoke test: start the built ebay-buddy CLI over stdio the way an MCP client
// (or `npx -y ebay-buddy`) does, with NO eBay credentials, and check that:
//   - the bin file has a node shebang
//   - an invalid argument is refused with a non-zero exit
//   - with no arguments it serves MCP over stdio and lists exactly 3 tools
//   - get_connection_status reports credentials_configured=false
//   - search_ebay fails cleanly instead of calling eBay
//   - nothing is written to stderr (no network call, no listener)
// eBay is never contacted: test/smoke-guard.mjs replaces fetch.
//
// Usage: npm run smoke            (builds, then runs this file)
//        EBAY_BUDDY_SMOKE_BIN=<path to an installed dist/browse-core/cli.js> node test/smoke.mjs
// Exit code 0 = pass.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.join(here, "..");
const repoPackage = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const bin = path.resolve(
  process.env.EBAY_BUDDY_SMOKE_BIN || path.join(repoRoot, repoPackage.bin["ebay-buddy"]),
);
const guard = pathToFileURL(path.join(here, "smoke-guard.mjs")).href;
const EXPECTED_TOOLS = ["get_connection_status", "get_ebay_item", "search_ebay"];

function fail(msg) {
  console.error("FAIL: " + msg);
  process.exit(1);
}
function pass(msg) {
  console.log("PASS: " + msg);
}

// Environment with no eBay or MCP settings at all, whatever the caller has set.
const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(EBAY_|MCP_|PUBLIC_BASE_URL$|PORT$|NODE_OPTIONS$)/i.test(name)),
);

// 0. The bin file exists, and its package version is the one we expect.
if (!existsSync(bin)) fail("bin not found at " + bin + " (run npm run build first)");
const binPackage = JSON.parse(readFileSync(path.join(path.dirname(bin), "..", "..", "package.json"), "utf8"));
const firstLine = readFileSync(bin, "utf8").split(/\r?\n/, 1)[0];
if (firstLine !== "#!/usr/bin/env node") fail("bin is missing the node shebang: " + JSON.stringify(firstLine));
pass(`bin ${binPackage.name}@${binPackage.version} has a node shebang`);

// 1. An invalid argument is refused with a non-zero exit and a stderr message.
const bad = spawnSync(process.execPath, [bin, "--not-a-real-flag"], {
  env: cleanEnv,
  encoding: "utf8",
  timeout: 15000,
});
if (bad.status === 0) fail("CLI accepted an invalid argument");
if (!/could not start/i.test(bad.stderr)) fail("unclear invalid-argument error: " + bad.stderr.slice(0, 300));
pass("invalid argument refused: " + bad.stderr.trim());

// 2. No arguments, no credentials: serve MCP over stdio.
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", guard, bin],
  env: cleanEnv,
  stderr: "pipe",
});
let stderr = "";
transport.stderr?.on("data", (chunk) => {
  stderr += chunk.toString();
});
const client = new Client({ name: "ebay-buddy-smoke", version: "1.0.0" });
const timer = setTimeout(() => fail("timed out after 60s"), 60000);
try {
  await client.connect(transport);
  const server = client.getServerVersion();
  if (server?.version !== binPackage.version)
    fail(`server reports version ${server?.version}, package is ${binPackage.version}`);
  pass(`stdio server started without credentials (${server.name} ${server.version})`);

  const names = (await client.listTools()).tools.map((t) => t.name).sort();
  if (JSON.stringify(names) !== JSON.stringify(EXPECTED_TOOLS)) fail("unexpected tools: " + names.join(", "));
  pass("tools listed: " + names.join(", "));

  const status = await client.callTool({ name: "get_connection_status", arguments: {} });
  const s = status.structuredContent;
  if (status.isError || !s) fail("get_connection_status returned an error");
  if (s.credentials_configured !== false) fail("credentials_configured should be false, got " + s.credentials_configured);
  if (s.provider_access !== "not_checked") fail("provider_access should be not_checked, got " + s.provider_access);
  if (s.environment !== "sandbox") fail("default environment should be sandbox, got " + s.environment);
  if (s.connector_version !== binPackage.version) fail("connector_version mismatch: " + s.connector_version);
  pass(
    `get_connection_status: credentials_configured=${s.credentials_configured}, ` +
      `environment=${s.environment}, provider_access=${s.provider_access}`,
  );

  const search = await client.callTool({ name: "search_ebay", arguments: { q: "Saga 1", limit: 1 } });
  if (search.isError !== true) fail("search_ebay succeeded without credentials");
  pass("search_ebay without credentials returns an error: " + search.content?.[0]?.text);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
} finally {
  clearTimeout(timer);
  await client.close().catch(() => {});
}
if (stderr !== "") fail("server wrote to stderr: " + stderr.slice(0, 300));
pass("no stderr output (no network call, no listener)");
process.exit(0);
