import {
  fieldDisplayLabel, fieldDisplayValue, formatTimestamp, internalTermReplacements, replaceInternalTerms,
  toolFieldDisplay, toolFieldDisplayProblems
} from '../../src/tools/tool-field-display';

// Feature 018 D5: display metadata a Tool definition declares, and how answers use it.
const schema = {
  type: 'object', additionalProperties: false, properties: {
    Data: { type: 'object', additionalProperties: false, properties: {
      AvgCompletionRate: { type: 'object', additionalProperties: false, description: '完工率', 'x-label': '平均完工率', properties: {
        Current: { type: 'number', description: '本期', 'x-unit': '%' },
        Trend: { type: 'string', enum: ['up', 'down', 'neutral'], 'x-label': '趨勢', 'x-value-labels': { up: '上升', down: '下降', neutral: '持平' } }
      } },
      TimeRange: { type: 'string', enum: ['thisMonth'], description: '本次統計期間', 'x-value-labels': { thisMonth: '本月' } },
      LastUpdated: { type: 'string', description: '最後更新時間', 'x-format': 'datetime' },
      Rate: { type: 'number', 'x-format': 'ratio' },
      Items: { type: 'array', description: '工單', items: { type: 'object', properties: {
        OrderNo: { type: 'string', 'x-label': '工單號' }, Weight: { type: 'number' } } } },
      Rows: { type: 'array', items: { type: 'object', required: ['Status'], properties: {
        Status: { type: 'string', enum: ['open', 'late'], 'x-label': '狀態', 'x-value-labels': { open: '處理中', late: '已逾期' } },
        Due: { type: 'string', 'x-format': 'date' } } } }
    } }
  }
};

describe('Tool field display metadata', () => {
  it('derives labels per path segment, value labels, format and list item labels', () => {
    expect(toolFieldDisplay(schema, 'Data.AvgCompletionRate.Current')).toEqual({ labels: ['', '平均完工率', '本期'] });
    expect(toolFieldDisplay(schema, 'Data.AvgCompletionRate.Trend')).toEqual({ labels: ['', '平均完工率', '趨勢'],
      valueLabels: { up: '上升', down: '下降', neutral: '持平' } });
    expect(toolFieldDisplay(schema, 'Data.LastUpdated')).toEqual({ labels: ['', '最後更新時間'], format: 'datetime' });
    expect(toolFieldDisplay(schema, 'Data.Rate')).toEqual({ format: 'ratio' });
    expect(toolFieldDisplay(schema, 'Data.Items')).toEqual({ labels: ['', '工單'], itemLabels: { OrderNo: '工單號' }, itemOrder: ['OrderNo', 'Weight'] });
    expect(toolFieldDisplay(schema, 'Data.Rows')).toEqual({ itemLabels: { Status: '狀態' }, itemOrder: ['Status', 'Due'],
      itemFields: { Status: { valueLabels: { open: '處理中', late: '已逾期' } }, Due: { format: 'date' } } });
  });

  it('applies the value labels and format of each list item field (Feature 018 D8)', () => {
    const rows = toolFieldDisplay(schema, 'Data.Rows');
    expect(fieldDisplayValue({ Status: 'late', Due: '2026-12-14' }, rows)).toBe('狀態 已逾期，Due 2026/12/14');
    // Stored definitions and facts lose key order: `required` decides, then the remaining fields.
    expect(fieldDisplayValue({ Due: '2026-12-14', Status: 'late' }, rows)).toBe('狀態 已逾期，Due 2026/12/14');
    const stored = { type: 'array', items: { type: 'object', required: ['orderNo', 'sku', 'status'],
      properties: { sku: { type: 'string' }, status: { type: 'string' }, orderNo: { type: 'string' }, note: { type: 'string' } } } };
    expect(toolFieldDisplay({ type: 'object', properties: { list: stored } }, 'list').itemOrder).toEqual(['orderNo', 'sku', 'status', 'note']);
    // Feature 019: x-list-fields picks the fields of one list line, in its own order.
    const short = { ...stored, 'x-list-fields': ['status', 'orderNo'] };
    expect(toolFieldDisplay({ type: 'object', properties: { list: short } }, 'list').listFields).toEqual(['status', 'orderNo']);
    for (const listFields of [[], ['orderNo', 'orderNo'], ['missing'], 'orderNo']) {
      expect(toolFieldDisplayProblems({ type: 'object', properties: { list: { ...stored, 'x-list-fields': listFields } } })
        .map((problem) => problem.pointer)).toEqual(['/properties/list/x-list-fields']);
    }
    expect(toolFieldDisplayProblems({ type: 'object', properties: { total: { type: 'integer', 'x-list-fields': ['orderNo'] } } })
      .map((problem) => problem.pointer)).toEqual(['/properties/total/x-list-fields']);
    expect(fieldDisplayValue(true, undefined)).toBe('是');
    expect(fieldDisplayValue(false, undefined)).toBe('否');
    expect(internalTermReplacements({ 'Data.Rows': rows }).get('late')).toBe('已逾期');
  });

  it('shows labels, value labels, Asia/Taipei times, ratios, missing values and list items', () => {
    const trend = toolFieldDisplay(schema, 'Data.AvgCompletionRate.Trend');
    expect(fieldDisplayLabel('Data.AvgCompletionRate.Trend', trend)).toBe('平均完工率／趨勢');
    expect(fieldDisplayLabel('Data.Rate', toolFieldDisplay(schema, 'Data.Rate'))).toBe('Data.Rate');
    expect(fieldDisplayValue('up', trend)).toBe('上升');
    expect(fieldDisplayValue('2026-12-09T07:05:00Z', { format: 'datetime' })).toBe('2026/12/09 15:05');
    expect(fieldDisplayValue('2026-12-09T07:05:00.123Z', undefined)).toBe('2026/12/09 15:05');
    expect(fieldDisplayValue('2026-12-31T20:00:00+00:00', { format: 'date' })).toBe('2027/01/01');
    expect(fieldDisplayValue(0.8125, { format: 'ratio' })).toBe('81.25%');
    expect(fieldDisplayValue(87.256, undefined)).toBe('87.26');
    expect(fieldDisplayValue(null, undefined)).toBe('未提供');
    expect(fieldDisplayValue('', { format: 'date' })).toBe('未提供');
    expect(fieldDisplayValue({ OrderNo: 'OS123', Weight: 12 }, { itemLabels: { OrderNo: '工單號' } })).toBe('工單號 OS123，Weight 12');
    expect(formatTimestamp('not a time')).toBeUndefined();
  });

  it('reports every invalid display keyword with its pointer', () => {
    expect(toolFieldDisplayProblems(schema)).toEqual([]);
    const broken = { type: 'object', properties: {
      A: { type: 'number', 'x-label': '' },
      B: { type: 'string', 'x-value-labels': { up: '上升' } },
      C: { type: 'string', enum: ['up'], 'x-value-labels': { down: '下降' } },
      D: { type: 'number', 'x-format': 'currency' },
      E: { type: 'array', items: { type: 'object', properties: { F: { type: 'string', 'x-label': 'x'.repeat(49) } } } }
    } };
    expect(toolFieldDisplayProblems(broken).map((problem) => problem.pointer)).toEqual([
      '/properties/A/x-label', '/properties/B/x-value-labels', '/properties/C/x-value-labels', '/properties/D/x-format',
      '/properties/E/items/properties/F/x-label']);
    expect(() => toolFieldDisplay(broken, 'D')).toThrow('x-format');
  });

  it('replaces field names, dotted paths, labelled values and timestamps in answer text, whole words only', () => {
    const terms = internalTermReplacements({
      'Data.AvgCompletionRate.Current': toolFieldDisplay(schema, 'Data.AvgCompletionRate.Current'),
      'Data.AvgCompletionRate.Trend': toolFieldDisplay(schema, 'Data.AvgCompletionRate.Trend'),
      'Data.TimeRange': toolFieldDisplay(schema, 'Data.TimeRange')
    });
    expect(replaceInternalTerms('本期（AvgCompletionRate.Current）為 0%，趨勢 up，期間 thisMonth，更新於 2026-12-09T07:05:00Z。', terms))
      .toBe('本期（平均完工率／本期）為 0%，趨勢 上升，期間 本月，更新於 2026/12/09 15:05。');
    expect(replaceInternalTerms('Current 值', terms)).toBe('本期 值');
    expect(replaceInternalTerms('upgrade 與 CurrentValue 不變', terms)).toBe('upgrade 與 CurrentValue 不變');
  });
});

describe('item units (Feature 019)', () => {
  it('keeps an item field unit and shows it after the value', () => {
    const listSchema = { type: 'object', properties: { rows: { type: 'array', 'x-label': '各狀態', items: { type: 'object', required: ['name', 'share'],
      properties: { name: { type: 'string', 'x-label': '狀態' }, share: { type: 'number', 'x-label': '佔比', 'x-unit': '%' } } } } } };
    const metadata = toolFieldDisplay(listSchema, 'rows');
    expect(metadata.itemFields).toEqual({ share: { unit: '%' } });
    expect(fieldDisplayValue({ name: 'open', share: 60 }, metadata)).toBe('狀態 open，佔比 60 %');
  });
});

describe('field order (Feature 019)', () => {
  it('ranks a displayed field by its position in each parent required list', () => {
    const ordered = { type: 'object', required: ['B', 'A'], properties: {
      A: { type: 'number', 'x-label': '甲' },
      B: { type: 'object', 'x-label': '乙', required: ['Y', 'X'], properties: { X: { type: 'number', 'x-label': '丙' }, Y: { type: 'number' } } } } };
    expect(toolFieldDisplay(ordered, 'A').rank).toEqual([1]);
    expect(toolFieldDisplay(ordered, 'B.X').rank).toEqual([0, 1]);
    // A field with no display label gets no metadata for its order.
    expect(toolFieldDisplay({ type: 'object', required: ['A'], properties: { A: { type: 'number' } } }, 'A')).toEqual({});
  });
});

