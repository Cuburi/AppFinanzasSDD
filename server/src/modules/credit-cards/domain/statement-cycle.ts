export type StatementCycleInput = {
  closingDay: number;
  dueDay: number;
  today: Date;
};

export type StatementCycle = {
  cycleStart: string;
  cycleEnd: string;
  cutoffDate: string;
  dueDate: string;
  from: Date;
  to: Date;
};

export type StatementPeriod = {
  periodStart: string;
  periodEnd: string;
  cutoffDate: string;
  from: Date;
  to: Date;
};

export type StatementPeriodSplit = {
  closedStatement: StatementPeriod & { dueDate: string };
  inProgressCycle: StatementPeriod;
};

const dateOnlyUtc = (year: number, monthIndex: number, day: number) => new Date(Date.UTC(year, monthIndex, day));
const daysInUtcMonth = (year: number, monthIndex: number) => dateOnlyUtc(year, monthIndex + 1, 0).getUTCDate();
const clampDay = (year: number, monthIndex: number, day: number) => Math.min(day, daysInUtcMonth(year, monthIndex));
const clampedUtcDate = (year: number, monthIndex: number, day: number) => dateOnlyUtc(year, monthIndex, clampDay(year, monthIndex, day));
const addUtcDays = (date: Date, days: number) => dateOnlyUtc(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days);
const dateKey = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The payment is due on the first `dueDay` after the cutoff: the same month when that day comes after the
 * cutoff (cutoff 6, payment 16 → 16th of the cutoff month), otherwise the next month (cutoff 15, payment 4).
 */
const dueDateAfterCutoff = (cutoff: Date, dueDay: number) => {
  const sameMonth = clampedUtcDate(cutoff.getUTCFullYear(), cutoff.getUTCMonth(), dueDay);
  return sameMonth > cutoff ? sameMonth : clampedUtcDate(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, dueDay);
};

export const calculateStatementCycle = ({ closingDay, dueDay, today }: StatementCycleInput): StatementCycle => {
  const todayDate = dateOnlyUtc(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const thisMonthCutoff = clampedUtcDate(todayDate.getUTCFullYear(), todayDate.getUTCMonth(), closingDay);
  const cycleEnd = todayDate > thisMonthCutoff ? clampedUtcDate(todayDate.getUTCFullYear(), todayDate.getUTCMonth() + 1, closingDay) : thisMonthCutoff;
  const previousCutoff = clampedUtcDate(cycleEnd.getUTCFullYear(), cycleEnd.getUTCMonth() - 1, closingDay);
  const cycleStart = addUtcDays(previousCutoff, 1);
  const dueDate = dueDateAfterCutoff(cycleEnd, dueDay);

  return {
    cycleStart: dateKey(cycleStart),
    cycleEnd: dateKey(cycleEnd),
    cutoffDate: dateKey(cycleEnd),
    dueDate: dateKey(dueDate),
    from: cycleStart,
    to: cycleEnd,
  };
};

const toStatementPeriod = (periodStart: Date, cutoff: Date): StatementPeriod => ({
  periodStart: dateKey(periodStart),
  periodEnd: dateKey(cutoff),
  cutoffDate: dateKey(cutoff),
  from: periodStart,
  to: cutoff,
});

/**
 * The `count` statement cutoffs starting with the cutoff of the period that contains `day` (a purchase on the
 * cutoff day belongs to that cutoff), one per month after it, clamped to short months like statements are.
 */
export const cutoffDatesFrom = (day: string, closingDay: number, count: number): string[] => {
  const date = new Date(`${day}T00:00:00.000Z`);
  const year = date.getUTCFullYear();
  const monthIndex = date.getUTCMonth();
  const firstMonthOffset = date <= clampedUtcDate(year, monthIndex, closingDay) ? 0 : 1;
  return Array.from({ length: count }, (_, index) => dateKey(clampedUtcDate(year, monthIndex + firstMonthOffset + index, closingDay)));
};

export const calculateStatementPeriodSplit = ({ closingDay, dueDay, today }: StatementCycleInput): StatementPeriodSplit => {
  const todayDate = dateOnlyUtc(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const thisMonthCutoff = clampedUtcDate(todayDate.getUTCFullYear(), todayDate.getUTCMonth(), closingDay);
  const closedCutoff = todayDate >= thisMonthCutoff ? thisMonthCutoff : clampedUtcDate(todayDate.getUTCFullYear(), todayDate.getUTCMonth() - 1, closingDay);
  const previousCutoff = clampedUtcDate(closedCutoff.getUTCFullYear(), closedCutoff.getUTCMonth() - 1, closingDay);
  const closedStatement = toStatementPeriod(addUtcDays(previousCutoff, 1), closedCutoff);
  const openCutoff = clampedUtcDate(closedCutoff.getUTCFullYear(), closedCutoff.getUTCMonth() + 1, closingDay);

  return {
    closedStatement: {
      ...closedStatement,
      dueDate: dateKey(dueDateAfterCutoff(closedCutoff, dueDay)),
    },
    inProgressCycle: toStatementPeriod(addUtcDays(closedCutoff, 1), openCutoff),
  };
};
