import type { CanonicalParameterValueV1, CapabilityParameterDefinitionV1 } from './capability-pack.types';

// Pure canonical parameter value rules (no Nest), shared by the parameter resolver, binding rules and offline validation.

const SAFE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/**
 * Period codes of the `timeRange` parameter that the time-range parser recognizes. Some (tomorrow, next_week,
 * recent_days, …) are recognized only so a question naming them is never answered with a Tool for another period
 * (Feature 018 D3); recognizing a period never means a Tool provides it. Capability Packs may compare two of them
 * (`comparesWith`, D4).
 */
export const TIME_RANGE_PERIODS = Object.freeze(['today', 'yesterday', 'tomorrow', 'this_week', 'last_week', 'next_week',
  'this_month', 'last_month', 'next_month', 'last_three_months', 'recent_days'] as const);
export type TimeRangePeriod = (typeof TIME_RANGE_PERIODS)[number];

/** Calendar periods a `dateRange` parameter may offer (Feature 018 D9): weeks start on Monday, in Asia/Taipei. */
export const DATE_RANGE_PERIODS = Object.freeze(['today', 'yesterday', 'tomorrow', 'this_week', 'last_week', 'next_week',
  'this_month', 'last_month', 'next_month'] as const);
export type DateRangePeriod = (typeof DATE_RANGE_PERIODS)[number];

/** Feature 019 D2: calendar periods in words, as answers state them. */
export const DATE_RANGE_PERIOD_LABELS: Readonly<Record<DateRangePeriod, string>> = Object.freeze({
  today: '今天', yesterday: '昨天', tomorrow: '明天', this_week: '本週', last_week: '上週', next_week: '下週',
  this_month: '本月', last_month: '上個月', next_month: '下個月'
});
const CURRENT_PERIODS: readonly string[] = ['today', 'this_week', 'this_month'];

/**
 * Feature 019 D2: the period a query covered for one canonical value, with the dates an answer states. A `to_date`
 * current period ends today; any other period keeps its last day.
 */
export function queryPeriod(term: string, period: string, toDate: boolean, now: Date):
  Readonly<{ term: string; label: string; start: string; end: string; toDate?: true }> | undefined {
  const bounds = dateRangeBounds(period, now);
  if (!bounds) return undefined;
  const runsToToday = toDate && CURRENT_PERIODS.includes(period);
  const today = dateRangeBounds('today', now)!.start;
  return Object.freeze({ term, label: DATE_RANGE_PERIOD_LABELS[period as DateRangePeriod], start: bounds.start,
    end: runsToToday ? today : bounds.end, ...(runsToToday && period !== 'today' ? { toDate: true as const } : {}) });
}

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The first and last day (`YYYY-MM-DD`, Asia/Taipei) of a period; whole weeks and months, not "to date". */
export function dateRangeBounds(period: string, now: Date): Readonly<{ start: string; end: string }> | undefined {
  const today = new Date(Math.floor((now.getTime() + TAIPEI_OFFSET_MS) / DAY_MS) * DAY_MS);
  const days = (count: number) => new Date(today.getTime() + count * DAY_MS);
  const monday = days(-((today.getUTCDay() + 6) % 7));
  const week = (offset: number) => [new Date(monday.getTime() + offset * 7 * DAY_MS), new Date(monday.getTime() + (offset * 7 + 6) * DAY_MS)];
  const month = (offset: number) => [new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1)),
    new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset + 1, 0))];
  const ranges: Record<DateRangePeriod, Date[]> = {
    today: [today, today], yesterday: [days(-1), days(-1)], tomorrow: [days(1), days(1)],
    this_week: week(0), last_week: week(-1), next_week: week(1),
    this_month: month(0), last_month: month(-1), next_month: month(1)
  };
  const range = (DATE_RANGE_PERIODS as readonly string[]).includes(period) ? ranges[period as DateRangePeriod] : undefined;
  return range ? Object.freeze({ start: isoDate(range[0]), end: isoDate(range[1]) }) : undefined;
}

/** A date bound as the mapping's format: `YYYY-MM-DD`, or the first or last second of that day in Asia/Taipei. */
export function formatDateBound(date: string, bound: 'start' | 'end', format: 'date' | 'datetime' = 'date'): string {
  if (format === 'date') return date;
  // Whole seconds: SQL Server datetime rounds .999 up to the next day.
  return `${date}T${bound === 'start' ? '00:00:00' : '23:59:59'}+08:00`;
}

function isoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

export function validateCapabilityCanonicalValue(
  definition: CapabilityParameterDefinitionV1,
  value: unknown
): CanonicalParameterValueV1 | undefined {
  return normalizeCandidate(definition, value);
}

export function normalizeCandidate(
  definition: CapabilityParameterDefinitionV1,
  candidate: unknown
): CanonicalParameterValueV1 | undefined {
  if (typeof candidate !== 'string') return undefined;
  const value = candidate.normalize('NFKC').trim();
  if (definition.type === 'enum') {
    const semantic = normalizeSemantic(value);
    const match = definition.values.find((entry) => normalizeSemantic(entry.value) === semantic ||
      entry.aliases.some((alias) => normalizeSemantic(alias) === semantic));
    return match?.value;
  }
  if (value.length === 0 || value.length > definition.maxLength || !SAFE_IDENTIFIER.test(value)) return undefined;
  if (definition.prefixes.length > 0 && !definition.prefixes.some((prefix) => value.startsWith(prefix))) return undefined;
  return value;
}

export function normalizeSemantic(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\p{P}\p{S}\s]+/gu, ' ').trim();
}
