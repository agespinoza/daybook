# Daybook

An appointments API that cannot book the same time twice, even when ten people ask for it at the
same moment. The page lets you try.

**Live:** [daybook.agespinoza.com](https://daybook.agespinoza.com)

It is the calendar of an invented bicycle workshop with two mechanics. TypeScript, SQL, and one
runtime library ([Hono](https://hono.dev/), for the routes).

## The problem

The obvious way to book is to check that a time is free and then save the appointment. Between those
two steps, someone else can do the same, and both get the appointment. It rarely happens in tests and
it does happen in production.

## How it works

The rule lives in the database, not in the code. A day is cut into blocks of 15 minutes, and an
appointment takes every block it touches:

```sql
CREATE TABLE taken_blocks (
  mechanic_id    INTEGER NOT NULL,
  block          INTEGER NOT NULL,
  appointment_id TEXT NOT NULL,
  PRIMARY KEY (mechanic_id, block)
);
```

The primary key allows each block only once per mechanic. To book, the code does not ask whether the
time is free. It saves the appointment and its blocks in one transaction, and if any block is taken,
the database rejects all of it. The code then tries the next mechanic, or answers `409`.

| File                         | What it does                                               |
| ---------------------------- | ---------------------------------------------------------- |
| `src/appointments.ts`        | Books, cancels and finds free times. Start here.           |
| `migrations/0001_schema.sql` | The tables and their rules                                 |
| `src/schedule.ts`            | Opening hours and start times                              |
| `src/time.ts`                | Local time to UTC, also on the days when the clocks change |
| `src/code.ts`                | The private code of each appointment                       |
| `src/index.ts`               | Routes, checks of the input and errors                     |
| `web/`                       | The page, in seven languages, without a framework          |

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

You need Node.js 22 or newer.

```sh
npm install
cp .dev.vars.example .dev.vars
npm run dev        # http://localhost:8787
npm test           # runs against a real local database
npm run check      # types and formatting
```

### PostgreSQL, in progress

Daybook is moving from D1 to PostgreSQL. The API does not use it yet.

PostgreSQL can say "these times must not overlap" directly, so the blocks of 15 minutes are not needed there:

```sql
EXCLUDE USING gist (mechanic_id WITH =, tstzrange(starts_at, ends_at) WITH &&)
WHERE (cancelled_at IS NULL)
```

With Docker running:

```sh
npm run db         # starts PostgreSQL 18 with the tables, only for this computer
npm run db:test    # checks what the database refuses by itself, also with 20 clients at once
npm run db:reset   # deletes the local data and starts again
```

## Deploy

It runs on Cloudflare Workers with a D1 database. For your own copy, run `npx wrangler d1 create
daybook`, and put its id and your own address in `wrangler.jsonc`. Then:

```sh
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
npx wrangler secret put CODE_SECRET      # once: a long random text
```

## Decisions

- **Blocks instead of comparing start and end times.** SQLite cannot declare "these ranges must not
  overlap". With blocks, an ordinary primary key does it. The cost is a few small rows per
  appointment, and lengths that must be multiples of 15 minutes.
- **A repeated request books once.** If the connection drops, the client cannot know whether the
  booking was saved. It can send the same request with the same key and get the same reply.
- **Codes are computed, not stored.** Each is an HMAC of the appointment's id. A leaked database would
  not contain them.
- **A wrong code gets the same answer as a wrong id**, so nobody can discover which ids exist.
- **No personal data.** The demo is public, so it does not ask for names or contact details.

## Known limits

- The opening hours are in the code. A real workshop would edit them, and would need holidays.
- Mechanics are tried in order, so the first one gets more work.
- There is no way to move an appointment. You cancel it and book another.
- Anyone can book, up to 120 requests per minute (cancelling is not limited). The demo deletes every appointment each night.

## License

GPL-3.0-or-later.
