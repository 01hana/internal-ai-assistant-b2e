import { acceptedNumbers, numbersIn, unsupportedNumbers } from '../../src/assistant/generation/answer-number-check';

// Feature 019 D3: the numbers of an answer's opening sentences must be ones the data holds. Synthetic values only.
describe('answer number check', () => {
  it('reads dates, months and days, times, plain numbers, percentages and identifiers in canonical form', () => {
    expect(numbersIn('R-1001 於 2026/12/8 10:05 完成，共 1,200 筆，12 月 14 日起增加 25%，平均 3.50')).toEqual([
      { kind: 'number', value: 'R-1001' },
      { kind: 'date', value: '2026-12-08' },
      { kind: 'time', value: '10:05' },
      { kind: 'monthDay', value: '12-14' },
      { kind: 'number', value: '1200' },
      { kind: 'number', value: '25', percent: true },
      { kind: 'number', value: '3.5' }
    ]);
    expect(numbersIn('全形 ３２５ 筆')).toEqual([{ kind: 'number', value: '325' }]);
    expect(numbersIn('本週沒有資料')).toEqual([]);
    expect(numbersIn('數量 36〔1〕；流程見文件〔2〕')).toEqual([{ kind: 'number', value: '36' }]);
  });

  it('accepts numbers the data holds, as written or displayed, and refuses the others', () => {
    const accepted = acceptedNumbers(['紀錄：共 322 筆（只列出前 8 筆）', '本週（2026-12-14～2026-12-20）'],
      [{ totalCount: 322, rate: 0.25, items: [{ recordNo: 'R-1001', dueDate: '2026-12-18' }] }]);
    expect(unsupportedNumbers('本週共 322 筆，列出前 8 筆。', accepted)).toEqual([]);
    expect(unsupportedNumbers('完成率 25%，R-1001 於 12/18 到期。', accepted)).toEqual([]);
    expect(unsupportedNumbers('本週（12 月 14 日到 2026/12/20）', accepted)).toEqual([]);
    expect(unsupportedNumbers('本週共 8 筆。', accepted)).toEqual([]);
    expect(unsupportedNumbers('本週共 320 筆，R-1002 逾期。', accepted)).toEqual(['R-1002', '320']);
    expect(unsupportedNumbers('完成率 30%。', accepted)).toEqual(['30']);
  });

  it('accepts numbers from the question itself', () => {
    const accepted = acceptedNumbers(['3 天內到期的有哪些？'], [{ totalCount: 2 }]);
    expect(unsupportedNumbers('3 天內到期的共 2 筆。', accepted)).toEqual([]);
  });
});
