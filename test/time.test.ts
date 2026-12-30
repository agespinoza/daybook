import { expect, test } from "vitest";
import { localToUtc } from "../src/time";

const NEW_YORK = "America/New_York";
const utc = (date: string, minutes: number, zone = NEW_YORK) => new Date(localToUtc(date, minutes, zone)).toISOString();

test("nine in the morning is a different UTC hour in winter and in summer", () => {
  expect(utc("2027-01-15", 9 * 60)).toBe("2027-01-15T14:00:00.000Z");
  expect(utc("2027-07-15", 9 * 60)).toBe("2027-07-15T13:00:00.000Z");
});

test("the days when the clocks change use the offset of that hour, not of midnight", () => {
  expect(utc("2027-03-14", 9 * 60)).toBe("2027-03-14T13:00:00.000Z");
  expect(utc("2027-11-07", 9 * 60)).toBe("2027-11-07T14:00:00.000Z");
});

test("zones ahead of UTC and with half hours", () => {
  expect(utc("2027-01-15", 9 * 60, "Asia/Kolkata")).toBe("2027-01-15T03:30:00.000Z");
});
