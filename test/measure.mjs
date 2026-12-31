// How long the API takes, for one or more running copies:
//   node test/measure.mjs http://localhost:8787 http://localhost:8788
// First raise the limit of requests of each copy: REQUESTS_PER_MINUTE for Node.js, "ratelimits" in wrangler.jsonc for
// Workers. It books and cancels hundreds of appointments, so use it only with copies made for this.
const copies = process.argv.slice(2);
const ROUNDS = 3; // each round starts with a different copy
const times = Object.fromEntries(copies.map((copy) => [copy, {}]));

const dates = Array.from({ length: 28 }, (_, day) =>
  new Date(Date.now() + (day + 1) * 86_400_000).toISOString().slice(0, 10),
);

async function send(copy, path, options) {
  const began = performance.now();
  const reply = await fetch(`${copy}/api${path}`, options);
  const body = await reply.json();
  if (![200, 201, 409].includes(reply.status)) throw new Error(`${copy}${path}: ${reply.status}`);
  return { status: reply.status, body, ms: performance.now() - began };
}

const openings = (copy, number) => send(copy, `/openings?service=flat-tire&date=${dates[number % dates.length]}`);
const book = (copy, start) =>
  send(copy, "/appointments", {
    method: "POST",
    headers: { "Idempotency-Key": crypto.randomUUID() },
    body: JSON.stringify({ service: "flat-tire", start }),
  });
const cancel = (copy, { id, code }) =>
  send(copy, `/appointments/${id}`, { method: "DELETE", headers: { Authorization: `Bearer ${code}` } });

/** Sends the requests one after another, and keeps how long each took. */
async function measure(copy, name, items, request) {
  const replies = [];
  for (const item of items) replies.push(await request(copy, item));
  (times[copy][name] ??= []).push(...replies.map(({ ms }) => ms));
  return replies.map(({ body }) => body);
}

/** Requests per second when 20 people ask without a pause. */
async function measureTogether(copy, total = 600, people = 20) {
  let next = 0;
  const began = performance.now();
  const person = async () => {
    while (next < total) await openings(copy, next++);
  };
  await Promise.all(Array.from({ length: people }, person));
  (times[copy]["openings per second, 20 people"] ??= []).push((total * 1000) / (performance.now() - began));
}

/** Twenty people want the same time. There are two mechanics, so any other result is a bug. */
async function race(copy, start) {
  const replies = await Promise.all(Array.from({ length: 20 }, () => book(copy, start)));
  const booked = replies.filter(({ status }) => status === 201);
  if (booked.length !== 2) throw new Error(`${copy}: ${booked.length} bookings in a race`);
  for (const { body } of booked) await cancel(copy, body);
}

const numbers = (length) => Array.from({ length }, (_, number) => number);
const starts = [];
for (const day of dates.keys()) {
  starts.push(...(await openings(copies[0], day)).body.openings.map(({ start }) => start));
}
for (const copy of copies) for (const number of numbers(60)) await openings(copy, number); // warm up

for (const round of numbers(ROUNDS)) {
  for (const turn of copies.keys()) {
    const copy = copies[(round + turn) % copies.length];
    const booked = await measure(copy, "book", starts.slice(0, 100), book);
    await measure(copy, "openings", numbers(150), openings);
    await measure(copy, "cancel", booked, cancel);
    await measureTogether(copy);
    for (const start of starts.slice(100, 110)) await race(copy, start);
  }
}

const median = (values) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];
console.log(`Medians, in milliseconds unless it says otherwise. ${ROUNDS * 10} races per copy, all with 2 bookings.`);
console.table(
  Object.fromEntries(
    copies.map((copy) => [
      copy,
      Object.fromEntries(
        Object.entries(times[copy]).map(([name, values]) => [name, Number(median(values).toFixed(1))]),
      ),
    ]),
  ),
);
