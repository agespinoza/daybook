import type { ClientBase } from "pg";
import { isStartTime, startTimes } from "./schedule";

const MINUTE = 60_000;

export interface Service {
  id: string;
  minutes: number;
}

export interface Appointment {
  id: string;
  service: string;
  mechanic: string;
  startsAt: Date;
  endsAt: Date;
  cancelledAt: Date | null;
}

export interface Opening {
  start: Date;
  freeMechanics: number;
}

export type Booking =
  { result: "booked" | "repeated"; appointment: Appointment } | { result: "taken" | "not-offered" | "key-reused" };

export async function listServices(db: ClientBase): Promise<Service[]> {
  const { rows } = await db.query<Service>("SELECT id, minutes FROM services ORDER BY minutes");
  return rows;
}

export async function findService(db: ClientBase, id: string): Promise<Service | null> {
  const { rows } = await db.query<Service>("SELECT id, minutes FROM services WHERE id = $1", [id]);
  return rows[0] ?? null;
}

/** The start times that still have a free mechanic, with how many are free. */
export async function openings(db: ClientBase, service: Service, date: string, now: number): Promise<Opening[]> {
  const starts = startTimes(date, service.minutes, now).map((start) => new Date(start));
  // The overlap is written as in the rule that protects the table, so both always agree.
  const { rows } = await db.query<Opening>(
    `SELECT start, count(*)::integer AS "freeMechanics"
     FROM unnest($1::timestamptz[]) AS start CROSS JOIN mechanics m
     WHERE NOT EXISTS (
       SELECT FROM appointments a
       WHERE a.mechanic_id = m.id AND a.cancelled_at IS NULL
         AND tstzrange(a.starts_at, a.ends_at) && tstzrange(start, start + $2 * interval '1 minute')
     )
     GROUP BY start ORDER BY start`,
    [starts, service.minutes],
  );
  return rows;
}

/**
 * Book a time with any free mechanic.
 *
 * It does not ask first whether the time is free, because someone else could take it between the
 * question and the booking. It tries to save the appointment, and the database says no if it overlaps.
 */
export async function book(
  db: ClientBase,
  service: Service,
  start: number,
  requestKey: string,
  now: number,
): Promise<Booking> {
  const earlier = await repeated(db, service, start, requestKey);
  if (earlier) return earlier;
  if (!isStartTime(start, service.minutes, now)) return { result: "not-offered" };

  const end = start + service.minutes * MINUTE;
  const { rows: mechanics } = await db.query<{ id: number }>("SELECT id FROM mechanics ORDER BY id");

  for (const mechanic of mechanics) {
    // When a rule refuses the row, DO NOTHING returns no rows instead of an error. A plain INSERT can
    // also deadlock when many clients want the same time.
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO appointments (id, request_key, service_id, mechanic_id, starts_at, ends_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING RETURNING id`,
      [crypto.randomUUID(), requestKey, service.id, mechanic.id, new Date(start), new Date(end)],
    );
    if (rows[0]) return { result: "booked", appointment: (await findAppointment(db, rows[0].id))! };
  }
  // Nobody was free, or the same request arrived twice at the same moment and the other copy won.
  return (await repeated(db, service, start, requestKey)) ?? { result: "taken" };
}

/** What an earlier request with the same key did, or null if there was none. */
async function repeated(db: ClientBase, service: Service, start: number, requestKey: string): Promise<Booking | null> {
  const { rows } = await db.query<{ id: string }>("SELECT id FROM appointments WHERE request_key = $1", [requestKey]);
  if (!rows[0]) return null;
  const appointment = (await findAppointment(db, rows[0].id))!;
  const same = appointment.service === service.id && appointment.startsAt.getTime() === start;
  return same ? { result: "repeated", appointment } : { result: "key-reused" };
}

export async function findAppointment(db: ClientBase, id: string): Promise<Appointment | null> {
  const { rows } = await db.query<Appointment>(
    `SELECT a.id, a.service_id AS service, m.name AS mechanic,
            a.starts_at AS "startsAt", a.ends_at AS "endsAt", a.cancelled_at AS "cancelledAt"
     FROM appointments a JOIN mechanics m ON m.id = a.mechanic_id
     WHERE a.id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/** Cancel, which frees the time. Cancelling twice changes nothing the second time. */
export async function cancel(db: ClientBase, id: string, now: number): Promise<void> {
  await db.query("UPDATE appointments SET cancelled_at = $1 WHERE id = $2 AND cancelled_at IS NULL", [
    new Date(now),
    id,
  ]);
}
