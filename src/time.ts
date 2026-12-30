const MINUTE = 60_000;

/** The UTC instant, in milliseconds, of a wall-clock time in a time zone. */
export function localToUtc(date: string, minutes: number, zone: string): number {
  const wallClock = Date.parse(`${date}T00:00:00Z`) + minutes * MINUTE;
  // The offset depends on the instant, which is what we are looking for. The first pass gets close
  // enough to know on which side of a clock change it falls, and the second is exact.
  const close = wallClock - offset(wallClock, zone);
  return wallClock - offset(close, zone);
}

/** The local date (YYYY-MM-DD) at an instant. */
export function localDate(instant: number, zone: string): string {
  return new Date(instant + offset(instant, zone)).toISOString().slice(0, 10);
}

/** How far the zone's clocks are ahead of UTC at an instant, in milliseconds. */
function offset(instant: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const shown = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return shown - Math.floor(instant / 1000) * 1000;
}
