import { Hono, type Context } from "hono";
import type { ClientBase } from "pg";
import * as appointments from "./appointments";
import type { Appointment } from "./appointments";
import { codeFor, isCode } from "./code";
import type { Database } from "./database";
import { DAYS_AHEAD, isDate, ZONE } from "./schedule";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const SERVICE_ID = /^[a-z-]{1,40}$/;
const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/;
const MAX_BODY_BYTES = 1000;

/** What the API needs from the place where it runs: worker.ts or server.ts. */
interface Bindings {
  database: Database;
  secret: string;
  /** Counts a request of this visitor, and says whether they are still under the limit. */
  allow: () => Promise<boolean>;
}
type App = { Bindings: Bindings; Variables: { db: ClientBase } };

class ApiError extends Error {
  constructor(
    readonly status: 400 | 404 | 409 | 413 | 422 | 429,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const api = new Hono<App>().basePath("/api");

api.onError((error, c) => {
  if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status);
  console.error(error);
  return c.json({ error: { code: "internal", message: "Something went wrong." } }, 500);
});
api.notFound((c) => c.json({ error: { code: "not-found", message: "There is nothing here." } }, 404));

api.use(async (c, next) => {
  c.header("Cache-Control", "no-store");
  // Cancelling is never limited: it frees a time, and it needs the private code.
  if (c.req.method === "DELETE") return next();
  if (!(await c.env.allow()))
    throw new ApiError(429, "too-many-requests", "Too many requests. Wait a minute and try again.");
  await next();
});

api.use((c, next) =>
  c.env.database((db) => {
    c.set("db", db);
    return next();
  }),
);

api.get("/services", async (c) =>
  c.json({ timeZone: ZONE, daysAhead: DAYS_AHEAD, services: await appointments.listServices(c.var.db) }),
);

api.get("/openings", async (c) => {
  const service = await requireService(c, c.req.query("service"));
  const date = c.req.query("date") ?? "";
  if (!isDate(date)) throw new ApiError(400, "bad-date", "date must be a real date written as YYYY-MM-DD.");
  const openings = await appointments.openings(c.var.db, service, date, Date.now());
  return c.json({
    openings: openings.map(({ start, freeMechanics }) => ({ start: start.toISOString(), freeMechanics })),
  });
});

api.post("/appointments", async (c) => {
  const requestKey = c.req.header("Idempotency-Key") ?? "";
  if (!UUID.test(requestKey)) throw new ApiError(400, "bad-key", "Send a new UUID in the Idempotency-Key header.");
  const body = await readBody(c);
  const service = await requireService(c, body.service);
  if (typeof body.start !== "string" || !UTC_TIME.test(body.start) || Number.isNaN(Date.parse(body.start))) {
    throw new ApiError(400, "bad-start", "start must be a UTC time such as 2027-01-15T14:00:00Z.");
  }

  const booking = await appointments.book(
    c.var.db,
    service,
    Date.parse(body.start),
    requestKey.toLowerCase(),
    Date.now(),
  );
  switch (booking.result) {
    case "taken":
      throw new ApiError(409, "taken", "Nobody is free at that time any more.");
    case "not-offered":
      throw new ApiError(422, "not-offered", "That is not one of the start times on offer.");
    case "key-reused":
      throw new ApiError(422, "key-reused", "This Idempotency-Key was already used for a different request.");
  }
  const { appointment } = booking;
  const code = await codeFor(appointment.id, c.env.secret);
  c.header("Location", `/api/appointments/${appointment.id}`);
  return c.json({ ...present(appointment), code }, booking.result === "booked" ? 201 : 200);
});

api.get("/appointments/:id", async (c) => c.json(present(await requireAppointment(c, c.req.param("id")))));

api.delete("/appointments/:id", async (c) => {
  const { id, startsAt, cancelledAt } = await requireAppointment(c, c.req.param("id"));
  if (cancelledAt === null && startsAt.getTime() <= Date.now()) {
    throw new ApiError(409, "already-started", "An appointment that has started cannot be cancelled.");
  }
  await appointments.cancel(c.var.db, id, Date.now());
  return c.json(present((await appointments.findAppointment(c.var.db, id))!));
});

async function requireService(c: Context<App>, id: unknown) {
  const service = typeof id === "string" && SERVICE_ID.test(id) ? await appointments.findService(c.var.db, id) : null;
  if (!service) throw new ApiError(400, "bad-service", "service must be one of the ids in /api/services.");
  return service;
}

/** A wrong code and a wrong id get the same answer, so nobody can find out which ids exist. */
async function requireAppointment(c: Context<App>, id: string): Promise<Appointment> {
  const code = (c.req.header("Authorization") ?? "").replace(/^Bearer /, "");
  const appointment = (await isCode(code, id, c.env.secret)) ? await appointments.findAppointment(c.var.db, id) : null;
  if (!appointment) throw new ApiError(404, "not-found", "No appointment has that id and code.");
  return appointment;
}

async function readBody(c: Context<App>): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (text.length > MAX_BODY_BYTES) throw new ApiError(413, "too-long", "The request is too long.");
  try {
    const body: unknown = JSON.parse(text);
    if (typeof body === "object" && body !== null) return body as Record<string, unknown>;
  } catch {
    // answered below
  }
  throw new ApiError(400, "bad-json", "The body must be a JSON object.");
}

const present = (a: Appointment) => ({
  id: a.id,
  service: a.service,
  mechanic: a.mechanic,
  start: a.startsAt.toISOString(),
  end: a.endsAt.toISOString(),
  status: a.cancelledAt === null ? "booked" : "cancelled",
});
