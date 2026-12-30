import { localDate, localToUtc } from "./time";

export const ZONE = "America/New_York";
export const DAYS_AHEAD = 30;
const DAY = 86_400_000;
const BLOCK = 15 * 60_000;
const START_EVERY = 30; // minutes between the start times that are offered

/** Opening and closing time in minutes after midnight, Sunday first. Closed days are null. */
const HOURS: ([number, number] | null)[] = [
  null,
  [9 * 60, 17 * 60],
  [9 * 60, 17 * 60],
  [9 * 60, 17 * 60],
  [9 * 60, 17 * 60],
  [9 * 60, 17 * 60],
  [10 * 60, 14 * 60],
];

/** True for a real date written as YYYY-MM-DD. "2027-02-30" is not one. */
export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

/** Every time at which a job of this length may start on a local date, taken or not. */
export function startTimes(date: string, minutes: number, now: number): number[] {
  if (date < localDate(now, ZONE) || date > localDate(now + DAYS_AHEAD * DAY, ZONE)) return [];
  const hours = HOURS[new Date(`${date}T00:00:00Z`).getUTCDay()];
  if (!hours) return [];
  const [opens, closes] = hours;
  const starts: number[] = [];
  for (let minute = opens; minute + minutes <= closes; minute += START_EVERY) {
    const start = localToUtc(date, minute, ZONE);
    if (start > now) starts.push(start);
  }
  return starts;
}

export function isStartTime(start: number, minutes: number, now: number): boolean {
  return startTimes(localDate(start, ZONE), minutes, now).includes(start);
}

/** The numbers of the 15-minute blocks between two instants. */
export function blocksBetween(start: number, end: number): number[] {
  const blocks: number[] = [];
  for (let time = start; time < end; time += BLOCK) blocks.push(time / BLOCK);
  return blocks;
}
