import { renderToolEvidence } from '../../src/assistant/generation/tool-evidence-renderer';
import type { ToolFieldMetadata } from '../../src/tools/tool-field-display';

// Feature 019 D1: the server lays out the data part of an answer. Synthetic records only.
const itemMetadata: ToolFieldMetadata = {
  labels: ['紀錄'],
  itemLabels: { recordNo: '單號', status: '狀態', dueDate: '到期日', amount: '金額' },
  itemFields: { status: { valueLabels: { open: '處理中', done: '完成' } }, dueDate: { format: 'date' } },
  itemOrder: ['recordNo', 'status', 'dueDate', 'amount']
};
const summaryMetadata: Record<string, ToolFieldMetadata> = {
  totalCount: { labels: ['符合條件的紀錄'], unit: '筆' },
  truncated: { labels: ['只列出前幾筆'] },
  items: itemMetadata
};
const record = (recordNo: string, status: string) => ({ amount: 1200, dueDate: '2026-12-20', status, recordNo });

describe('renderToolEvidence', () => {
  it('lays out a summarized list as a heading with the total and one line per record, in the declared field order', () => {
    const text = renderToolEvidence({
      facts: { items: [record('R-1001', 'open'), record('R-1002', 'done')], totalCount: 25, truncated: true },
      fieldMetadata: summaryMetadata
    }, { periodLine: '本週（2026-12-14～2026-12-20）' });
    expect(text).toBe([
      '本週（2026-12-14～2026-12-20）',
      '紀錄：共 25 筆（只列出前 2 筆）',
      '1. R-1001：狀態 處理中，到期日 2026/12/20，金額 1200',
      '2. R-1002：狀態 完成，到期日 2026/12/20，金額 1200'
    ].join('\n'));
  });

  it('heads the items list with the total when the summary also counts records by a field, and shows those counts on one line', () => {
    const text = renderToolEvidence({
      facts: { totalCount: 25, truncated: true, items: [record('R-1001', 'open'), record('R-1002', 'open')],
        countsByStatus: [{ value: 'open', count: 25 }] },
      fieldMetadata: { ...summaryMetadata, countsByStatus: { labels: ['各狀態筆數'], itemLabels: { value: '狀態', count: '筆數' },
        itemFields: { value: { valueLabels: { open: '處理中' } } } } }
    });
    expect(text).toBe([
      '各狀態筆數：處理中 25 筆',
      '紀錄：共 25 筆（只列出前 2 筆）',
      '1. R-1001：狀態 處理中，到期日 2026/12/20，金額 1200',
      '2. R-1002：狀態 處理中，到期日 2026/12/20，金額 1200'
    ].join('\n'));
    expect(renderToolEvidence({ facts: { totalCount: 0, truncated: false, items: [], countsByStatus: [] },
      fieldMetadata: { ...summaryMetadata, countsByStatus: { labels: ['各狀態筆數'] } } })).toBe('各狀態筆數：（無）\n紀錄：共 0 筆');
  });

  it('shows a list holding one record as that record, one field per line', () => {
    const text = renderToolEvidence({ facts: { totalCount: 1, truncated: false, items: [record('R-1001', 'open')] }, fieldMetadata: summaryMetadata });
    expect(text).toBe(['單號：R-1001', '狀態：處理中', '到期日：2026/12/20', '金額：1200'].join('\n'));
  });

  it('shows an empty summarized list by its total, and an empty plain list as none', () => {
    expect(renderToolEvidence({ facts: { totalCount: 0, truncated: false, items: [] }, fieldMetadata: summaryMetadata }))
      .toBe('紀錄：共 0 筆');
    expect(renderToolEvidence({ facts: { items: [] }, fieldMetadata: { items: itemMetadata } })).toBe('紀錄：（無）');
  });

  it('lists every scalar field with its label, unit and period, and a plain list of records without a total', () => {
    const text = renderToolEvidence({
      facts: { completed: 3, rate: 0.25, updatedAt: '2026-12-18T02:00:00Z', items: [record('R-1', 'open'), record('R-2', 'open')] },
      fieldMetadata: {
        completed: { labels: ['完成筆數'], unit: '筆', period: '本週' },
        rate: { labels: ['完成率'], format: 'ratio' },
        updatedAt: { labels: ['更新時間'] },
        items: itemMetadata
      }
    });
    expect(text).toBe([
      '完成筆數：3 筆（本週）', '完成率：25%', '更新時間：2026/12/18 10:00',
      '紀錄：共 2 筆',
      '1. R-1：狀態 處理中，到期日 2026/12/20，金額 1200',
      '2. R-2：狀態 處理中，到期日 2026/12/20，金額 1200'
    ].join('\n'));
  });

  it('returns the same text for the same evidence, whatever order its object keys arrive in', () => {
    const facts = { totalCount: 3, truncated: true, items: [record('R-1', 'open'), record('R-2', 'done')] };
    const reordered = { truncated: true, totalCount: 3, items: facts.items.map((item) => ({ recordNo: item.recordNo, amount: item.amount, status: item.status, dueDate: item.dueDate })) };
    expect(renderToolEvidence({ facts: reordered, fieldMetadata: summaryMetadata }))
      .toBe(renderToolEvidence({ facts, fieldMetadata: summaryMetadata }));
  });

  it('shows only the declared list fields on each line, in their order, and every field for one record', () => {
    const short: Record<string, ToolFieldMetadata> = { ...summaryMetadata, items: { ...itemMetadata, listFields: ['status', 'recordNo'] } };
    expect(renderToolEvidence({ facts: { totalCount: 2, truncated: false, items: [record('R-1', 'open'), record('R-2', 'done')] }, fieldMetadata: short }))
      .toBe(['紀錄：共 2 筆', '1. 處理中：單號 R-1', '2. 完成：單號 R-2'].join('\n'));
    expect(renderToolEvidence({ facts: { totalCount: 1, truncated: false, items: [record('R-1', 'open')] }, fieldMetadata: short }))
      .toBe(['單號：R-1', '狀態：處理中', '到期日：2026/12/20', '金額：1200'].join('\n'));
  });

  it('puts the fields of one labelled object on one line, and leaves out a field that only repeats the period', () => {
    const text = renderToolEvidence({
      facts: { Data: { Rate: { Current: 80, Previous: 75, Trend: 'up' }, Period: 'thisWeek', Updated: '2026-12-20T02:00:00Z' } },
      fieldMetadata: {
        'Data.Rate.Current': { labels: ['', '完工率', '本週'], unit: '%' },
        'Data.Rate.Previous': { labels: ['', '完工率', '上週'], unit: '%' },
        'Data.Rate.Trend': { labels: ['', '完工率', '趨勢'], valueLabels: { up: '上升' } },
        'Data.Period': { labels: ['', '統計期間'], valueLabels: { thisWeek: '本週' } },
        'Data.Updated': { labels: ['', '最後更新時間'], format: 'datetime' }
      }
    }, { periodLine: '期間：本週（2026-12-14～2026-12-20）', periodLabels: ['本週'] });
    expect(text).toBe(['期間：本週（2026-12-14～2026-12-20）', '完工率：本週 80 %，上週 75 %，趨勢 上升',
      '最後更新時間：2026/12/20 10:00'].join('\n'));
  });

  it('shows fields in the order the schema declares, not the alphabetical order of stored facts', () => {
    const text = renderToolEvidence({
      facts: { Rate: { Change: 5, Current: 80, Previous: 75 }, Count: { Change: 1, Current: 3, Previous: 2 } },
      fieldMetadata: {
        'Rate.Current': { labels: ['完工率', '本週'], rank: [0, 0] }, 'Rate.Previous': { labels: ['完工率', '上週'], rank: [0, 1] },
        'Rate.Change': { labels: ['完工率', '增減'], rank: [0, 2] }, 'Count.Current': { labels: ['完工數', '本週'], rank: [1, 0] },
        'Count.Previous': { labels: ['完工數', '上週'], rank: [1, 1] }, 'Count.Change': { labels: ['完工數', '增減'], rank: [1, 2] }
      }
    });
    expect(text).toBe(['完工率：本週 80，上週 75，增減 5', '完工數：本週 3，上週 2，增減 1'].join('\n'));
  });

  it('leads each list line with the record name and shows item units', () => {
    const text = renderToolEvidence({
      facts: { rows: [{ name: 'open', count: 3, share: 60 }, { name: 'done', count: 2, share: 40 }] },
      fieldMetadata: { rows: { labels: ['各狀態'], itemLabels: { name: '狀態', count: '筆數', share: '佔比' }, itemOrder: ['name', 'count', 'share'],
        itemFields: { name: { valueLabels: { open: '處理中', done: '完成' } }, share: { unit: '%' } } } }
    });
    expect(text).toBe(['各狀態：共 2 筆', '1. 處理中：筆數 3，佔比 60 %', '2. 完成：筆數 2，佔比 40 %'].join('\n'));
  });

  it('shows only the evidence it is given: no field beyond the projected facts appears', () => {
    const text = renderToolEvidence({ facts: { completed: 3 }, fieldMetadata: { ...summaryMetadata, completed: { labels: ['完成筆數'] } } });
    expect(text).toBe('完成筆數：3');
  });
});
