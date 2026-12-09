// Preloaded by test/smoke.mjs with --import. The smoke test must never reach
// eBay or open a listener in stdio mode; either one is reported on stderr,
// which the smoke test requires to stay empty.
import net from "node:net";

globalThis.fetch = async () => {
  process.stderr.write("SMOKE-GUARD: unexpected network call\n");
  throw new Error("Network is disabled in the smoke test.");
};
net.Server.prototype.listen = function () {
  process.stderr.write("SMOKE-GUARD: unexpected listener in stdio mode\n");
  throw new Error("Listeners are disabled in the smoke test.");
};
