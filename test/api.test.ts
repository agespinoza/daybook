import { env } from "cloudflare:test";
import { beforeEach, expect, test, vi } from "vitest";
import { withDatabase } from "../src/database";
import worker from "../src/index";

const NOW = new Date("2027-01-08T12:00:00Z");
const NINE = "2027-01-11T14:00:00.000Z"; // Monday, 9:00 in New York

const sql = (text: string, values: unknown[] = []) =>
  withDatabase(env.DB.connectionString, (db) => db.query(text, values));

beforeEach(async () => {
  vi.setSystemTime(NOW);
  await sql("DELETE FROM appointments");
});

interface Reply {
  status: number;
  // The tests check these fields, so a loose type is enough here.
  body: any;
}

async function send(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  bindings = env,
): Promise<Reply> {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const request = new Request(`https://daybook.test/api${path}`, { method, headers, body: text });
  const response = await worker.fetch(request, bindings);
  return { status: response.status, body: await response.json() };
}

const book = (service: string, start: string, key: string = crypto.randomUUID()) =>
  send("POST", "/appointments", { service, start }, { "Idempotency-Key": key });

const withCode = (method: string, { id, code }: { id: string; code: string }) =>
  send(method, `/appointments/${id}`, undefined, { Authorization: `Bearer ${code}` });

const freeAt = async (service: string, start: string) => {
  const { body } = await send("GET", `/openings?service=${service}&date=${start.slice(0, 10)}`);
  return body.openings.find((opening: { start: string }) => opening.start === start)?.freeMechanics ?? 0;
};

const saved = async () => (await sql("SELECT FROM appointments")).rowCount;

test("book, look it up, cancel, and the time is free again", async () => {
  expect(await freeAt("tune-up", NINE)).toBe(2);
  const booked = await book("tune-up", NINE);
  expect(booked.status).toBe(201);
  expect(booked.body).toMatchObject({
    service: "tune-up",
    start: NINE,
    end: "2027-01-11T15:30:00.000Z",
    status: "booked",
  });
  expect(await freeAt("tune-up", NINE)).toBe(1);

  expect((await withCode("GET", booked.body)).body.status).toBe("booked");
  expect((await withCode("DELETE", booked.body)).body.status).toBe("cancelled");
  expect(await freeAt("tune-up", NINE)).toBe(2);
});

test("twenty requests at once for one time: only as many bookings as mechanics", async () => {
  const replies = await Promise.all(Array.from({ length: 20 }, () => book("brakes", NINE)));
  const booked = replies.filter((reply) => reply.status === 201);
  expect(booked).toHaveLength(2);
  expect(new Set(booked.map((reply) => reply.body.mechanic)).size).toBe(2);
  expect(replies.filter((reply) => reply.status === 409)).toHaveLength(18);
  expect(await saved()).toBe(2); // a rejected request leaves nothing behind
});

test("jobs that overlap only in part are rejected too", async () => {
  await book("tune-up", NINE); // 9:00 to 10:30
  await book("tune-up", NINE);
  expect((await book("flat-tire", "2027-01-11T15:00:00Z")).body.error.code).toBe("taken"); // 10:00
  expect((await book("flat-tire", "2027-01-11T15:30:00Z")).status).toBe(201); // 10:30, right after
});

test("the database refuses an overlap even without the API", async () => {
  const { body } = await book("flat-tire", NINE);
  const copy = `INSERT INTO appointments
    SELECT gen_random_uuid(), gen_random_uuid(), service_id, mechanic_id, starts_at, ends_at FROM appointments WHERE id = $1`;
  await expect(sql(copy, [body.id])).rejects.toThrow("one_job_at_a_time");
});

test("repeating a request, even at the same moment, books once and gives the same reply", async () => {
  const key = crypto.randomUUID();
  const replies = await Promise.all([1, 2, 3, 4, 5].map(() => book("flat-tire", NINE, key)));
  expect(replies.map((reply) => reply.status).sort()).toEqual([200, 200, 200, 200, 201]);
  expect(new Set(replies.map((reply) => JSON.stringify(reply.body))).size).toBe(1);
  expect(await saved()).toBe(1);
});

test("a key cannot be used again for another request", async () => {
  const key = crypto.randomUUID();
  await book("flat-tire", NINE, key);
  expect((await book("brakes", NINE, key)).body.error.code).toBe("key-reused");
});

test("cancelling twice is harmless, and does not free a time that someone else took", async () => {
  const first = await book("flat-tire", NINE);
  await withCode("DELETE", first.body);
  await book("flat-tire", NINE);
  await book("flat-tire", NINE);
  expect((await withCode("DELETE", first.body)).status).toBe(200);
  expect(await freeAt("flat-tire", NINE)).toBe(0);
});

test("an appointment that has started cannot be cancelled", async () => {
  const { body } = await book("flat-tire", NINE);
  vi.setSystemTime(new Date(NINE));
  expect((await withCode("DELETE", body)).body.error.code).toBe("already-started");
});

test("without the right code, an appointment looks like one that does not exist", async () => {
  const { body } = await book("flat-tire", NINE);
  const other = await book("brakes", NINE);
  const replies = await Promise.all([
    withCode("GET", { id: body.id, code: "" }),
    withCode("GET", { id: body.id, code: other.body.code }),
    withCode("DELETE", { id: body.id, code: "f".repeat(64) }),
    withCode("GET", { id: crypto.randomUUID(), code: body.code }),
  ]);
  for (const reply of replies) expect(reply).toEqual(replies[0]);
  expect(replies[0]!.status).toBe(404);
});

test.each([
  ["no key", { service: "brakes", start: NINE }, {}, 400, "bad-key"],
  ["unknown service", { service: "paint", start: NINE }, undefined, 400, "bad-service"],
  [
    "service with a character that PostgreSQL cannot store",
    { service: "\0", start: NINE },
    undefined,
    400,
    "bad-service",
  ],
  ["start without a zone", { service: "brakes", start: "2027-01-11T14:00:00" }, undefined, 400, "bad-start"],
  ["start that is not a time", { service: "brakes", start: "2027-99-99T14:00:00Z" }, undefined, 400, "bad-start"],
  ["closed", { service: "brakes", start: "2027-01-10T15:00:00Z" }, undefined, 422, "not-offered"],
  ["in the past", { service: "brakes", start: "2027-01-07T15:00:00Z" }, undefined, 422, "not-offered"],
  ["not JSON", "{", undefined, 400, "bad-json"],
  ["too long", " ".repeat(2000), undefined, 413, "too-long"],
])("bad request: %s", async (_name, body, headers, status, code) => {
  const reply = await send("POST", "/appointments", body, headers ?? { "Idempotency-Key": crypto.randomUUID() });
  expect([reply.status, reply.body.error.code]).toEqual([status, code]);
  expect(await saved()).toBe(0);
});

test("bad dates and unknown paths", async () => {
  expect((await send("GET", "/openings?service=brakes&date=2027-02-30")).body.error.code).toBe("bad-date");
  expect((await send("GET", "/nothing")).status).toBe(404);
});

test("the nightly reset frees every time", async () => {
  await book("flat-tire", NINE);
  await worker.scheduled({} as ScheduledController, env);
  expect(await saved()).toBe(0);
  expect(await freeAt("flat-tire", NINE)).toBe(2);
});

test("over the limit, nobody can book, but anyone can still cancel", async () => {
  const { body } = await book("flat-tire", NINE);
  const limited = { ...env, LIMITER: { limit: async () => ({ success: false }) } };
  const key = { "Idempotency-Key": crypto.randomUUID() };
  expect((await send("POST", "/appointments", { service: "brakes", start: NINE }, key, limited)).status).toBe(429);
  const code = { Authorization: `Bearer ${body.code}` };
  expect((await send("DELETE", `/appointments/${body.id}`, undefined, code, limited)).status).toBe(200);
});
