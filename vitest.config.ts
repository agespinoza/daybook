import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { TEST_DATABASE } from "./test/database";

export default defineConfig({
  test: { globalSetup: "./test/database.ts" },
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: { CODE_SECRET: "test-secret" },
        hyperdrives: { DB: TEST_DATABASE },
        ratelimits: { LIMITER: { namespace_id: "test", simple: { limit: 10_000, period: 60 } } },
      },
    }),
  ],
});
