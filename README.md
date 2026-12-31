# Daybook

An appointments API that cannot book the same time twice, even when ten people ask for it at the
same moment. The page lets you try.

**Live:** [daybook.agespinoza.com](https://daybook.agespinoza.com)

It is the calendar of an invented bicycle workshop with two mechanics. TypeScript, PostgreSQL, and
two runtime libraries: [Hono](https://hono.dev/) for the routes and
[node-postgres](https://node-postgres.com/) for the database.

> This branch moves Daybook from D1 (SQLite) to PostgreSQL. You can try it at a
> [test address](https://daybook-postgres.daily-data-lab.workers.dev). The live site stays on the D1 version, which is in
> `main`: [the measurements](#over-the-internet) explain why.

## The problem

The obvious way to book is to check that a time is free and then save the appointment. Between those
two steps, someone else can do the same, and both get the appointment. It rarely happens in tests and
it does happen in production.

## How it works

The rule lives in the database, not in the code. PostgreSQL refuses an appointment when another one
has the same mechanic and a time that overlaps:

```sql
EXCLUDE USING gist (mechanic_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
WHERE (cancelled_at IS NULL)
```

To book, the code does not ask whether the time is free. It tries to save the appointment with the
first mechanic, and if the database refuses it, with the next one. If nobody is left, it answers `409`.

| File                             | What it does                                               |
| -------------------------------- | ---------------------------------------------------------- |
| `src/appointments.ts`            | Books, cancels and finds free times. Start here.           |
| `postgres/migrations/`           | The tables and their rules                                 |
| `src/database.ts`                | Opens and closes the connection                            |
| `src/schedule.ts`                | Opening hours and start times                              |
| `src/time.ts`                    | Local time to UTC, also on the days when the clocks change |
| `src/code.ts`                    | The private code of each appointment                       |
| `src/api.ts`                     | Routes, checks of the input and errors                     |
| `src/worker.ts`, `src/server.ts` | Start the API on Cloudflare Workers and on Node.js         |
| `web/`                           | The page, in seven languages, without a framework          |

## The API

| Request                                            | Reply                                             |
| -------------------------------------------------- | ------------------------------------------------- |
| `GET /api/services`                                | Services, their length, and the time zone         |
| `GET /api/openings?service=brakes&date=2027-01-15` | Start times with a free mechanic                  |
| `POST /api/appointments`                           | `201` with the appointment and its private `code` |
| `GET /api/appointments/{id}`                       | The appointment                                   |
| `DELETE /api/appointments/{id}`                    | The appointment, now cancelled                    |

To book, send a new UUID in the `Idempotency-Key` header:

```sh
curl -X POST http://localhost:8787/api/appointments \
  -H "Idempotency-Key: $(uuidgen)" \
  -H "Content-Type: application/json" \
  -d '{"service": "brakes", "start": "2027-01-15T14:00:00Z"}'
```

To see or cancel an appointment, send its code: `Authorization: Bearer <code>`. Errors always look
like `{"error": {"code": "taken", "message": "..."}}`.

## Run it

With [Docker](https://www.docker.com/), one command starts PostgreSQL, the API and the page at
http://localhost:8787:

```sh
docker compose up --build
```

To work on the code, you also need Node.js 22 or newer:

```sh
npm install
cp .dev.vars.example .dev.vars
npm run dev        # the API as on Cloudflare, at the same address (first: docker compose stop api)
npm test           # the API, against PostgreSQL (first: npm run db)
npm run db:test    # what the database refuses by itself, also with 20 clients at once
npm run test:race  # 20 people book the same time over HTTP, in the copy that is running
npm run check      # types and formatting
npm run db:reset   # deletes the local data and starts again
```

The tests make their own databases and delete them, so they never touch the local data.

## Deploy

The test address runs on Cloudflare Workers and reaches PostgreSQL, hosted by [Neon](https://neon.com/), through
[Hyperdrive](https://developers.cloudflare.com/hyperdrive/). Its settings are in `env.test`, in `wrangler.jsonc`. To
publish your own copy, run `postgres/migrations/` in your database, put your Hyperdrive id there, and run
`npx wrangler deploy --env test --secrets-file <file>`, with a long random `CODE_SECRET` in the file. The id at the top of `wrangler.jsonc` is a placeholder.

## Decisions

- **A rule in the database instead of a check in the code.** Two requests can check at the same moment
  and both see a free time. Only the database sees every appointment.
- **Ranges instead of blocks.** The D1 version cuts the day into blocks of 15 minutes, because SQLite
  cannot declare "these ranges must not overlap". PostgreSQL can, so that table is gone.
- **`ON CONFLICT DO NOTHING` instead of catching an error.** A refused appointment is a normal answer
  here. In a test with 20 clients, plain inserts also deadlocked now and then.
- **The same API on Workers and on Node.js.** `api.ts` does not know where it runs. Each place brings
  its own connections, secret and limit of requests. Workers open a connection per request, and
  Node.js shares ten.
- **A repeated request books once.** If the connection drops, the client cannot know whether the
  booking was saved. It can send the same request with the same key and get the same reply.
- **Codes are computed, not stored.** Each is an HMAC of the appointment's id. A leaked database would
  not contain them.
- **A wrong code gets the same answer as a wrong id**, so nobody can discover which ids exist.
- **No personal data.** The demo is public, so it does not ask for names or contact details.

## Is PostgreSQL faster?

Not by itself. In all three, 20 people who wanted the same time at once always got exactly two bookings. Medians in
milliseconds:

|                                                    | D1, on Workers | PostgreSQL, on Workers | PostgreSQL, on Node.js |
| -------------------------------------------------- | -------------- | ---------------------- | ---------------------- |
| Book                                               | 4.2            | 9.2                    | 2.7                    |
| See the openings                                   | 3.2            | 8.2                    | 1.7                    |
| Cancel                                             | 2.6            | 6.8                    | 1.1                    |
| Openings per second, 20 people                     | 634            | 407                    | 1,297                  |
| See the openings, with 100,000 old appointments    | 3.2            | 8.0                    | 1.6                    |
| Openings per second, with 100,000 old appointments | 626            | 409                    | 1,323                  |

- **The connection costs more than the query.** Opening one took about 2.7 ms, and a simple query 0.3 ms. On Workers,
  each request opens its own. On Node.js, ten are shared.
- **Measuring found a mistake in the D1 version.** Its query for the openings did not name the mechanic, so it could not
  use the primary key and read the whole table of blocks. With 100,000 old appointments it took 7.6 ms, and 195 per
  second. The fix is [one condition](https://github.com/agespinoza/daybook/commit/b1764b6), and the table shows D1 after
  it. The demo had hidden the mistake, because it deletes everything each night.

What these numbers do not say: everything ran on one laptop (Apple M5 Pro, 30 December 2026), with Workers simulated by
`wrangler dev`. There is no network between the API and the database, and no Hyperdrive, which keeps connections open.
Booking takes five queries in both versions, so a distant database would cost more than any difference here. The last
column also changes the runtime, so it does not compare only the databases. To repeat it, see `test/measure.mjs`.

### Over the internet

The same day, from the same laptop: the live site against the test address. Medians of 25 tries, in milliseconds:

|                              | D1, live site | PostgreSQL, test address |
| ---------------------------- | ------------- | ------------------------ |
| The page, without a database | 61            | 61                       |
| See the openings             | 78            | 119                      |
| Book                         | 133           | 139                      |
| Cancel                       | 109           | 130                      |

- **The live site stays on D1.** PostgreSQL was a little slower here, and it adds another service that can fail. It would
  be worth it for several servers, for complex queries, or to keep the rule about overlaps in one line.
- **The code runs next to the database,** not next to the visitor. The visitor makes one trip, and a booking makes five
  to the database.
- **Hyperdrive's cache is off.** It can repeat an answer for a minute, so it would offer times that are already taken.
- **The first visit after a rest is slow:** 1.8 seconds in the one time I measured, against 0.3. Neon's free plan stops
  the database after five minutes without use.
- **The rule holds.** 20 people asked for the same time, in five separate races: always two bookings and 18 refusals.

One laptop and one place, so these numbers compare the two copies and do not predict what other visitors will see.

## Known limits

- In Docker, the limit of requests is counted in memory, so two copies of the API would count apart.
  Bookings are still safe, because the database decides.
- The opening hours are in the code. A real workshop would edit them, and would need holidays.
- Mechanics are tried in order, so the first one gets more work.
- There is no way to move an appointment. You cancel it and book another.
- Anyone can book, up to 120 requests per minute (cancelling is not limited). The demo deletes every appointment each night.

## License

GPL-3.0-or-later.
