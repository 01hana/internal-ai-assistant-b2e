import type { TimeRangePeriod } from '../capabilities/capability-parameter-values';
import { QueryUnderstandingClarificationNeed, QueryUnderstandingTimeRange } from './query-understanding.types';

export interface TimeRangeParseResult {
  timeRanges: QueryUnderstandingTimeRange[];
  clarificationNeeds: QueryUnderstandingClarificationNeed[];
}

export { TIME_RANGE_PERIODS } from '../capabilities/capability-parameter-values';

// Week-scoped phrases: 週, its variant 周, and the spoken 禮拜／星期.
const WEEK = '(?:週|周|禮拜|星期)';
type SpannedPeriod = Exclude<TimeRangePeriod, 'last_three_months'>;
const PATTERNS: readonly (readonly [SpannedPeriod, RegExp])[] = [
  ['today', /今天|今日/],
  ['yesterday', /昨天|昨日/],
  ['tomorrow', /明天|明日/],
  ['this_week', new RegExp(`(?:本|這個?)${WEEK}`)],
  ['last_week', new RegExp(`上個?${WEEK}`)],
  ['next_week', new RegExp(`下個?${WEEK}`)],
  ['this_month', /本月|這個月/],
  ['last_month', /上個?月/],
  ['next_month', /下個?月/],
  ['recent_days', /這幾天|近幾天|最近幾天|近日|這兩天|近兩天/]
];

export function parseTimeRanges(text: string, now: Date, timezone: string): TimeRangeParseResult {
  const today = toLocalDate(now, timezone);
  const thisWeekStart = addDays(today, -(today.getUTCDay() === 0 ? 6 : today.getUTCDay() - 1));
  const month = (offset: number) => [new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset, 1)),
    new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + offset + 1, 0))] as const;
  const span: Record<SpannedPeriod, readonly [Date, Date]> = {
    today: [today, today],
    yesterday: [addDays(today, -1), addDays(today, -1)],
    tomorrow: [addDays(today, 1), addDays(today, 1)],
    this_week: [thisWeekStart, addDays(thisWeekStart, 6)],
    last_week: [addDays(thisWeekStart, -7), addDays(thisWeekStart, -1)],
    next_week: [addDays(thisWeekStart, 7), addDays(thisWeekStart, 13)],
    this_month: month(0),
    last_month: month(-1),
    next_month: month(1),
    // A loose span ("these days"); only used to recognize the period, never to query an exact range.
    recent_days: [addDays(today, -3), addDays(today, 3)]
  };
  const ranges: QueryUnderstandingTimeRange[] = [];
  for (const [label, pattern] of PATTERNS) {
    const match = pattern.exec(text);
    if (match) ranges.push(toRange(label, span[label][0], span[label][1], timezone, match[0]));
  }
  if (text.includes('近三個月')) {
    ranges.push(toRange('last_three_months', addMonths(today, -3), today, timezone, '近三個月'));
  }

  const clarificationNeeds: QueryUnderstandingClarificationNeed[] = [];
  if (text.includes('最近') && ranges.length === 0) {
    clarificationNeeds.push({
      type: 'time_range',
      reason: 'unsupported_time_range',
      question: '請指定明確時間範圍，例如今天、上週、本月或近三個月。',
      blocking: true
    });
  }

  return { timeRanges: ranges, clarificationNeeds };
}

function toLocalDate(now: Date, timezone: string): Date {
  if (timezone === 'Asia/Taipei') {
    const taipeiOffsetMs = 8 * 60 * 60 * 1000;
    const taipeiDate = new Date(now.getTime() + taipeiOffsetMs);
    return new Date(Date.UTC(taipeiDate.getUTCFullYear(), taipeiDate.getUTCMonth(), taipeiDate.getUTCDate()));
  }

  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function addMonths(date: Date, months: number): Date {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

function toRange(
  label: string,
  start: Date,
  end: Date,
  timezone: string,
  source: string
): QueryUnderstandingTimeRange {
  return {
    label,
    start: toDateOnly(start),
    end: toDateOnly(end),
    timezone,
    source,
    confidence: 0.95
  };
}

function toDateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}
