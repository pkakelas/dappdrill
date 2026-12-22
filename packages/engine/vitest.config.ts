import { defineConfig } from "vitest/config";

// The test apps and chains are served on this machine, which the engine opens only where that is allowed.
export default defineConfig({ test: { env: { DAPPDRILL_DEV: "1" } } });
