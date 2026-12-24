const at = (iso: string) => new Date(`${iso}T12:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (day: string, n: number) => {
  const d = at(day);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};

export const RANGES = {
  today: "Today",
  yesterday: "Yesterday",
  week: "This week",
  lastweek: "Last week",
  month: "This month",
  lastmonth: "Last month",
  quarter: "This quarter",
  year: "This year",
} as const;
export type RangeKey = keyof typeof RANGES;

export function isRange(v: unknown): v is RangeKey {
  return typeof v === "string" && Object.hasOwn(RANGES, v);
}

/** First and last day of a named stretch, from today in company time. Weeks start Monday. */
export function rangeDays(key: RangeKey, today: string): { from: string; to: string } {
  const monday = plus(today, -((at(today).getUTCDay() + 6) % 7));
  const month = `${today.slice(0, 7)}-01`;
  const before = plus(month, -1);
  switch (key) {
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: plus(today, -1), to: plus(today, -1) };
    case "week":
      return { from: monday, to: today };
    case "lastweek":
      return { from: plus(monday, -7), to: plus(monday, -1) };
    case "month":
      return { from: month, to: today };
    case "lastmonth":
      return { from: `${before.slice(0, 7)}-01`, to: before };
    case "quarter": {
      const m = Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1;
      return { from: `${today.slice(0, 4)}-${String(m).padStart(2, "0")}-01`, to: today };
    }
    case "year":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}
