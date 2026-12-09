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
        OrderNo: { type: 'string', 'x-label': '工單號' }, Weight: { type: 'number' } } } }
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
    expect(toolFieldDisplay(schema, 'Data.Items')).toEqual({ labels: ['', '工單'], itemLabels: { OrderNo: '工單號' } });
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
