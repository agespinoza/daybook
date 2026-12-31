// Twenty people want the same time at the same moment, over HTTP: npm run test:race
// It works with any running copy, and cancels what it books.
const api = `${process.argv[2] ?? "http://localhost:8787"}/api`;
const PEOPLE = 20;

const get = async (path) => (await fetch(api + path)).json();

/** The first time on offer from tomorrow on. Some days are closed. */
async function firstOpening() {
  for (let days = 1; days <= 7; days++) {
    const date = new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
    const { openings } = await get(`/openings?service=brakes&date=${date}`);
    if (openings[0]) return openings[0];
  }
  throw new Error("No time on offer this week.");
}

const { start, freeMechanics } = await firstOpening();
const replies = await Promise.all(
  Array.from({ length: PEOPLE }, async () => {
    const reply = await fetch(`${api}/appointments`, {
      method: "POST",
      headers: { "Idempotency-Key": crypto.randomUUID() },
      body: JSON.stringify({ service: "brakes", start }),
    });
    return { status: reply.status, body: await reply.json() };
  }),
);

const booked = replies.filter(({ status }) => status === 201);
const refused = replies.filter(({ status }) => status === 409);
for (const { body } of booked) {
  await fetch(`${api}/appointments/${body.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${body.code}` },
  });
}

console.log(`${freeMechanics} mechanics free, ${PEOPLE} people: ${booked.length} booked, ${refused.length} refused`);
if (booked.length !== freeMechanics || booked.length + refused.length !== PEOPLE) process.exit(1);
