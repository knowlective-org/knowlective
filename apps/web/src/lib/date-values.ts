// The values of a child page table's date columns: DATE holds a day
// ("YYYY-MM-DD"), DATETIME a day and a time of day ("YYYY-MM-DDTHH:mm",
// the wall clock of whoever set it: no time zone, as a paper calendar).
// Calendars, timelines and filters work by the day (dayOf()); a DATETIME's
// day is moved keeping its time (withDay()).
// Shared by the browser and the server — keep dependency-free (unit tests:
// test/date-values.test.ts).

import { normalizeDate } from "../components/editor/grid-types";

export type DateType = "DATE" | "DATETIME";

export const isDateType = (type: string): type is DateType => type === "DATE" || type === "DATETIME";

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_TIME = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

function realDay(day: string): boolean {
  const m = DAY.exec(day);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

// Whether `value` is a value of a column of this type (not empty).
export function isDateValue(type: DateType, value: string): boolean {
  if (type === "DATE") return realDay(value);
  const m = DAY_TIME.exec(value);
  return !!m && realDay(m[1]);
}

// The day of a DATE or DATETIME value ("" for none or anything else).
export function dayOf(value: string): string {
  const day = value.slice(0, 10);
  return realDay(day) && (value.length === 10 || DAY_TIME.test(value)) ? day : "";
}

// The time of day of a DATETIME value ("HH:mm"), "" for none.
export function timeOf(value: string): string {
  const m = DAY_TIME.exec(value);
  return m && realDay(m[1]) ? `${m[2]}:${m[3]}` : "";
}

// The value with its day changed ("" clears it). A DATETIME keeps its time,
// or starts at midnight.
export function withDay(type: DateType, value: string, day: string): string {
  if (!day) return "";
  return type === "DATE" ? day : `${day}T${timeOf(value) || "00:00"}`;
}

// A value of a column of this type from typed or pasted text: a day as
// normalizeDate() reads it, with a time ("9:30", "09:30", "T09:30") after a
// space or a "T" for a DATETIME (none: midnight). "" for empty text, null
// for text that's no value of the column.
export function parseDateText(type: DateType, text: string): string | null {
  const s = text.normalize("NFKC").trim();
  if (s === "") return "";
  if (type === "DATE") return normalizeDate(s);
  const m = /^(.*?)(?:[\sT]+(\d{1,2}):(\d{2}))?$/.exec(s);
  if (!m) return null;
  const day = normalizeDate(m[1]);
  if (!day) return null;
  if (m[2] === undefined) return `${day}T00:00`;
  const [h, min] = [Number(m[2]), Number(m[3])];
  if (h > 23 || min > 59) return null;
  return `${day}T${String(h).padStart(2, "0")}:${m[3]}`;
}

// How a value reads in a cell, a card or a copy: "2026-12-18" or
// "2026-12-18 09:30".
export const dateText = (value: string): string => (DAY_TIME.test(value) ? value.replace("T", " ") : value);
