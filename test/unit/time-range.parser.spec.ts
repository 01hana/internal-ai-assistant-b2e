import { parseTimeRanges, TIME_RANGE_PERIODS } from '../../src/query-understanding/time-range.parser';

// 2026-12-09 is a Wednesday (Asia/Taipei); weeks start on Monday.
const NOW = new Date('2026-12-09T04:00:00Z');
const parse = (text: string) => parseTimeRanges(text, NOW, 'Asia/Taipei').timeRanges
  .map(({ label, start, end, source }) => ({ label, start, end, source }));

describe('time range parser', () => {
  it.each([
    ['今天新增幾張', 'today', '2026-12-09', '2026-12-09', '今天'],
    ['今日出貨', 'today', '2026-12-09', '2026-12-09', '今日'],
    ['昨天有異動的單', 'yesterday', '2026-12-08', '2026-12-08', '昨天'],
    ['明天要交貨的單', 'tomorrow', '2026-12-10', '2026-12-10', '明天'],
    ['本週完工幾張', 'this_week', '2026-12-07', '2026-12-13', '本週'],
    ['這週完工幾張', 'this_week', '2026-12-07', '2026-12-13', '這週'],
    ['這個禮拜完工幾張', 'this_week', '2026-12-07', '2026-12-13', '這個禮拜'],
    ['上週完工幾張', 'last_week', '2026-11-30', '2026-12-06', '上週'],
    ['上星期完工幾張', 'last_week', '2026-11-30', '2026-12-06', '上星期'],
    ['下週要交貨的單', 'next_week', '2026-12-14', '2026-12-20', '下週'],
    ['下周要交貨的單', 'next_week', '2026-12-14', '2026-12-20', '下周'],
    ['本月完工率', 'this_month', '2026-12-01', '2026-12-31', '本月'],
    ['這個月完工率', 'this_month', '2026-12-01', '2026-12-31', '這個月'],
    ['上個月完工率', 'last_month', '2026-11-01', '2026-11-30', '上個月'],
    ['下個月要交的單', 'next_month', '2027-01-01', '2027-01-31', '下個月'],
    ['這幾天快到期的單', 'recent_days', '2026-12-06', '2026-12-12', '這幾天']
  ])('recognizes %s', (text, label, start, end, source) => {
    expect(parse(text)).toEqual([{ label, start, end, source }]);
  });

  it('keeps every named period, in a fixed order, for a comparison', () => {
    expect(parse('本週完工幾張？比上週多還少？').map((range) => range.label)).toEqual(['this_week', 'last_week']);
  });

  it('crosses the year at the week and month boundary', () => {
    const ranges = parseTimeRanges('下週和下個月', new Date('2026-12-30T04:00:00Z'), 'Asia/Taipei').timeRanges;
    expect(ranges.map(({ label, start, end }) => ({ label, start, end }))).toEqual([
      { label: 'next_week', start: '2027-01-04', end: '2027-01-10' },
      { label: 'next_month', start: '2027-01-01', end: '2027-01-31' }]);
  });

  it('labels only known periods and still asks to clarify a bare 最近', () => {
    expect(parse('近三個月').map((range) => range.label)).toEqual(['last_three_months']);
    expect(TIME_RANGE_PERIODS).toContain('last_three_months');
    const result = parseTimeRanges('最近的完工率', NOW, 'Asia/Taipei');
    expect(result.timeRanges).toEqual([]);
    expect(result.clarificationNeeds).toEqual([expect.objectContaining({ reason: 'unsupported_time_range' })]);
  });

  it('finds no period in a question without one', () => {
    expect(parse('新增工單數是多少？')).toEqual([]);
  });
});
