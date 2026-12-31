import { blocksBetween, isStartTime, startTimes } from "./schedule";

const MINUTE = 60_000;

export interface Service {
  id: string;
  minutes: number;
}

export interface Appointment {
  id: string;
  service: string;
  mechanic: string;
  startsAt: number;
  endsAt: number;
  cancelledAt: number | null;
}

export type Booking =
  { result: "booked" | "repeated"; appointment: Appointment } | { result: "taken" | "not-offered" | "key-reused" };

export async function listServices(db: D1Database): Promise<Service[]> {
  const { results } = await db.prepare("SELECT id, minutes FROM services ORDER BY minutes").all<Service>();
  return results;
}

export async function findService(db: D1Database, id: string): Promise<Service | null> {
  return db.prepare("SELECT id, minutes FROM services WHERE id = ?").bind(id).first<Service>();
}

/** The start times that still have a free mechanic, with how many are free. */
export async function openings(db: D1Database, service: Service, date: string, now: number) {
  const starts = startTimes(date, service.minutes, now);
  const first = starts[0];
  const last = starts.at(-1);
  if (first === undefined || last === undefined) return [];

  const day = blocksBetween(first, last + service.minutes * MINUTE);
  const [mechanics, taken] = await db.batch<{ id: number; mechanic_id: number; block: number }>([
    db.prepare("SELECT id FROM mechanics"),
    // Without the mechanic, the database cannot use the primary key and reads the whole table.
    db
      .prepare(
        `SELECT mechanic_id, block FROM taken_blocks
         WHERE mechanic_id IN (SELECT id FROM mechanics) AND block BETWEEN ? AND ?`,
      )
      .bind(day[0], day.at(-1)),
  ]);
  const takenBlocks = new Set(taken!.results.map((row) => `${row.mechanic_id}:${row.block}`));

  return starts
    .map((start) => {
      const blocks = blocksBetween(start, start + service.minutes * MINUTE);
      const free = mechanics!.results.filter(({ id }) => blocks.every((block) => !takenBlocks.has(`${id}:${block}`)));
      return { start, freeMechanics: free.length };
    })
    .filter((opening) => opening.freeMechanics > 0);
}

/**
 * Book a time with any free mechanic.
 *
 * It does not ask first whether the time is free, because someone else could take it between the
 * question and the booking. It tries to take the blocks, and the database says no if one is taken.
 */
export async function book(
  db: D1Database,
  service: Service,
  start: number,
  requestKey: string,
  now: number,
): Promise<Booking> {
  const earlier = await repeated(db, service, start, requestKey);
  if (earlier) return earlier;
  if (!isStartTime(start, service.minutes, now)) return { result: "not-offered" };

  const end = start + service.minutes * MINUTE;
  const blocks = JSON.stringify(blocksBetween(start, end));
  const { results: mechanics } = await db.prepare("SELECT id FROM mechanics ORDER BY id").all<{ id: number }>();

  for (const mechanic of mechanics) {
    const id = crypto.randomUUID();
    try {
      // A batch is one transaction: the appointment and all its blocks are saved, or nothing is.
      await db.batch([
        db
          .prepare(
            `INSERT INTO appointments (id, request_key, service_id, mechanic_id, starts_at, ends_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .bind(id, requestKey, service.id, mechanic.id, start, end),
        db
          .prepare("INSERT INTO taken_blocks (mechanic_id, block, appointment_id) SELECT ?, value, ? FROM json_each(?)")
          .bind(mechanic.id, id, blocks),
      ]);
      return { result: "booked", appointment: (await findAppointment(db, id))! };
    } catch (error) {
      const message = String(error);
      if (message.includes("UNIQUE constraint failed: taken_blocks")) continue; // try the next mechanic
      if (!message.includes("UNIQUE constraint failed: appointments.request_key")) throw error;
      // The same request arrived twice at the same moment, and the other copy won.
      return (await repeated(db, service, start, requestKey))!;
    }
  }
  return { result: "taken" };
}

/** What an earlier request with the same key did, or null if there was none. */
async function repeated(db: D1Database, service: Service, start: number, requestKey: string): Promise<Booking | null> {
  const row = await db
    .prepare("SELECT id FROM appointments WHERE request_key = ?")
    .bind(requestKey)
    .first<{ id: string }>();
  if (!row) return null;
  const appointment = (await findAppointment(db, row.id))!;
  const same = appointment.service === service.id && appointment.startsAt === start;
  return same ? { result: "repeated", appointment } : { result: "key-reused" };
}

export async function findAppointment(db: D1Database, id: string): Promise<Appointment | null> {
  return db
    .prepare(
      `SELECT a.id, a.service_id AS service, m.name AS mechanic,
              a.starts_at AS startsAt, a.ends_at AS endsAt, a.cancelled_at AS cancelledAt
       FROM appointments a JOIN mechanics m ON m.id = a.mechanic_id
       WHERE a.id = ?`,
    )
    .bind(id)
    .first<Appointment>();
}

/** Cancel and free the time. Cancelling twice changes nothing the second time. */
export async function cancel(db: D1Database, id: string, now: number): Promise<void> {
  await db.batch([
    db.prepare("UPDATE appointments SET cancelled_at = ? WHERE id = ? AND cancelled_at IS NULL").bind(now, id),
    db.prepare("DELETE FROM taken_blocks WHERE appointment_id = ?").bind(id),
  ]);
}
