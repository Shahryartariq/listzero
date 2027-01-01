/** Midnight, and the first of the month, where the owner lives. Budgets count from there. */
export function periodStarts(now: Date, timeZone: string): { day: Date; month: Date } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(now)
      .map((p) => [p.type, Number(p.value)]),
  ) as Record<string, number>;
  const local = Date.UTC(parts.year!, parts.month! - 1, parts.day!, parts.hour!, parts.minute!, parts.second!);
  const ahead = local - Math.floor(now.getTime() / 1000) * 1000;
  return {
    day: new Date(Date.UTC(parts.year!, parts.month! - 1, parts.day!) - ahead),
    month: new Date(Date.UTC(parts.year!, parts.month! - 1, 1) - ahead),
  };
}
