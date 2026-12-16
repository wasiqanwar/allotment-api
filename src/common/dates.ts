const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

// Returns the UTC midnight timestamp for a real calendar date, or null.
export function parseIsoDate(value: string): number | null {
  const match = ISO_DATE.exec(value);
  if (!match) {
    return null;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const check = new Date(time);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return time;
}

// Number of days from `from` (inclusive) to `to` (exclusive).
export function daysBetween(from: number, to: number): number {
  return Math.round((to - from) / MS_PER_DAY);
}

// Every date in [from, to) as YYYY-MM-DD, in order. Both arguments are UTC midnight timestamps.
export function listDates(from: number, to: number): string[] {
  const dates: string[] = [];
  for (let time = from; time < to; time += MS_PER_DAY) {
    dates.push(new Date(time).toISOString().slice(0, 10));
  }
  return dates;
}
