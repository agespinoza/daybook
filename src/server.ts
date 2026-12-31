import { serve, type HttpBindings } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { api } from "./api";
import { pooled } from "./database";

/** Runs the API and the page on Node.js, which is what the Docker image does. */
const REQUESTS_PER_MINUTE = Number(process.env.REQUESTS_PER_MINUTE ?? 120);

const required = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}.`);
  return value;
};

const { database, close } = pooled(required("DATABASE_URL"));
const secret = required("CODE_SECRET");

// Counted in memory, so each copy of the server has its own count.
const requests = new Map<string, number>();
setInterval(() => requests.clear(), 60_000).unref();

const app = new Hono<{ Bindings: HttpBindings }>();
app.all("/api/*", (c) => {
  // The address of the connection. A header could be invented by the visitor.
  const visitor = c.env.incoming.socket.remoteAddress ?? "unknown";
  const allow = async () => {
    const count = (requests.get(visitor) ?? 0) + 1;
    requests.set(visitor, count);
    return count <= REQUESTS_PER_MINUTE;
  };
  return api.fetch(c.req.raw, { database, secret, allow });
});
app.use(serveStatic({ root: "./web" }));

const server = serve({ fetch: app.fetch, port: 8787 }, ({ port }) => console.log(`Listening on port ${port}`));

// Docker sends SIGTERM to stop. Finish the requests in progress, and then leave.
process.on("SIGTERM", () => server.close(() => void close()));
