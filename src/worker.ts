import { api } from "./api";
import { connectOnce } from "./database";

/** Runs the API on Cloudflare Workers. Cloudflare serves the page by itself. */
export default {
  fetch(request: Request, env) {
    const visitor = request.headers.get("cf-connecting-ip") ?? "local";
    const bindings = {
      database: connectOnce(env.DB.connectionString),
      secret: env.CODE_SECRET,
      allow: async () => (await env.LIMITER.limit({ key: visitor })).success,
    };
    return api.fetch(request, bindings);
  },
  /** The demo starts clean every night. */
  async scheduled(_controller, env) {
    await connectOnce(env.DB.connectionString)((db) => db.query("DELETE FROM appointments"));
  },
} satisfies ExportedHandler<Env>;
