import { expect, test } from "vitest";
import { blocksBetween, isDate, isStartTime, startTimes } from "../src/schedule";

const MONDAY = "2027-01-11";
const now = Date.parse("2027-01-08T12:00:00Z");
const at = (time: string) => Date.parse(`${MONDAY}T${time}:00Z`);

test("the last job of the day ends by closing time", () => {
  const starts = startTimes(MONDAY, 90, now);
  expect(starts[0]).toBe(at("14:00")); // 9:00 in New York
  expect(starts.at(-1)).toBe(at("20:30")); // 15:30, and it ends at 17:00
});

test("closed on Sunday, shorter on Saturday", () => {
  expect(startTimes("2027-01-10", 30, now)).toEqual([]);
  expect(startTimes("2027-01-09", 30, now)).toHaveLength(8);
});

test("only future times, and only within the next 30 days", () => {
  expect(startTimes(MONDAY, 30, at("20:00"))).toEqual([at("20:30"), at("21:00"), at("21:30")]);
  expect(startTimes("2027-01-07", 30, now)).toEqual([]);
  expect(startTimes("2027-02-05", 30, now)).not.toEqual([]);
  expect(startTimes("2027-02-08", 30, now)).toEqual([]);
});

test("a start time must be exactly one of those on offer", () => {
  expect(isStartTime(at("14:30"), 30, now)).toBe(true);
  expect(isStartTime(at("14:15"), 30, now)).toBe(false);
  expect(isStartTime(at("14:30") + 1, 30, now)).toBe(false);
  expect(isStartTime(at("13:30"), 30, now)).toBe(false);
});

test("a job takes every 15-minute block it touches", () => {
  expect(blocksBetween(at("14:00"), at("14:45"))).toHaveLength(3);
});

test("dates must exist", () => {
  expect(isDate("2028-02-29")).toBe(true);
  for (const wrong of ["2027-02-29", "2027-13-01", "27-1-1", "", "tomorrow"]) expect(isDate(wrong)).toBe(false);
});
