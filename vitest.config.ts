import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.jsonc" },
      miniflare: {
        bindings: { CODE_SECRET: "test-secret", MIGRATIONS: await readD1Migrations("migrations") },
        ratelimits: { LIMITER: { namespace_id: "test", simple: { limit: 10_000, period: 60 } } },
      },
    })),
  ],
});
