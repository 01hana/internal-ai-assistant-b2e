import { loadFeature010Export } from '../support/feature010-red-contract.helper';

type Normalizer = { normalize(input: Record<string, unknown>): Record<string, unknown> };
type NormalizerConstructor = new () => Normalizer;

describe('Feature 010 grounded Tool evidence normalization RED (T007)', () => {
  it('normalizes only successful executed, projected, attached Tool evidence [FAIL_REASON=MISSING_FEATURE010_BEHAVIOR]', () => {
    const result = normalizer().normalize(validInput());
    expect(result).toEqual(expect.objectContaining({
      kind: 'TOOL', needId: 'need-tool-1', evidenceRefId: 'evidence-tool-1', toolCallId: 'tool-call-1',
      canonicalToolKey: 'inventory.stock-on-hand', projectedFacts: { sku: 'SKU-001', quantity: 17 },
      fieldPaths: ['sku', 'quantity'], observedAt: '2026-09-17T01:00:00.000Z'
    }));
    expect(JSON.stringify(result)).not.toMatch(/rawResponse|connectorContextRef|credential|permissionSnapshot|secret/i);
  });

  it.each([
    ['failed ToolCall', { status: 'failed', executionStatus: 'failed' }],
    ['blocked ToolCall', { status: 'blocked', executionStatus: 'not_started' }],
    ['pending ToolCall', { status: 'pending', executionStatus: 'not_started' }],
    ['successful but not executed ToolCall', { status: 'success', executionStatus: 'in_progress' }],
    ['failed projection', { projectionStatus: 'failed' }],
    ['detached EvidenceRef', { evidenceAttached: false }]
  ])('rejects %s [FAIL_REASON=MISSING_FEATURE010_BEHAVIOR]', (_case, override) => {
    const target = normalizer();
    expect(() => target.normalize({ ...validInput(), ...override })).toThrow(/reject|invalid|successful|projected|attached/i);
  });

  it.each([
    ['raw connector output', { rawResponse: { quantity: 999 } }],
    ['pre-projection data', { preProjectionData: { internalQuantity: 999 } }],
    ['undeclared field', { projectedFacts: { sku: 'SKU-001', quantity: 17, internalMargin: 0.92 } }],
    ['credential', { credential: 'secret' }],
    ['permission snapshot', { permissionSnapshot: { allowed: true } }]
  ])('rejects prohibited %s [FAIL_REASON=MISSING_FEATURE010_BEHAVIOR]', (_case, prohibited) => {
    const target = normalizer();
    expect(() => target.normalize({ ...validInput(), ...prohibited })).toThrow(/prohibited|undeclared|invalid|reject/i);
  });
});

// Feature 019 D1: the list fields a Tool definition declares reach the answer renderer; malformed ones are rejected.
describe('grounded Tool evidence display metadata', () => {
  const list = { ...validInput(), projectedFacts: { items: [{ sku: 'SKU-001', quantity: 17 }] }, declaredFieldPaths: ['items'] };
  it('keeps list fields', () => {
    const result = normalizer().normalize({ ...list, fieldMetadata: { items: { itemOrder: ['sku', 'quantity'], listFields: ['quantity'] } } });
    expect(result.fieldMetadata).toEqual({ items: { itemOrder: ['sku', 'quantity'], listFields: ['quantity'] } });
  });
  it.each([[[]], [['bad field']], ['quantity']])('rejects list fields %j', (listFields) => {
    expect(() => normalizer().normalize({ ...list, fieldMetadata: { items: { listFields } } })).toThrow();
  });
  // Feature 019 D2: the periods the planner kept, checked again; malformed ones are rejected.
  it('keeps the query periods and rejects malformed ones', () => {
    const periods = [{ term: '到期日', label: '本週', start: '2026-12-14', end: '2026-12-20' }];
    expect(normalizer().normalize({ ...list, periods }).periods).toEqual(periods);
    for (const bad of [[{ ...periods[0], start: '2026/12/14' }], [{ ...periods[0], end: '2026-12-01' }], [{ ...periods[0], extra: 1 }], []]) {
      expect(() => normalizer().normalize({ ...list, periods: bad })).toThrow();
    }
  });
});

function normalizer(): Normalizer {
  const Target = loadFeature010Export<NormalizerConstructor>({
    taskId: 'T007', fromTestDirectory: __dirname,
    modulePath: '../../src/assistant/grounding/grounded-tool-evidence.normalizer',
    exportName: 'GroundedToolEvidenceNormalizer', capability: 'projected-only Tool evidence normalization'
  });
  return new Target();
}

function validInput() {
  return {
    needId: 'need-tool-1', evidenceRefId: 'evidence-tool-1', toolCallId: 'tool-call-1',
    canonicalToolKey: 'inventory.stock-on-hand', status: 'success', executionStatus: 'executed', projectionStatus: 'succeeded',
    evidenceAttached: true, projectedFacts: { sku: 'SKU-001', quantity: 17 }, declaredFieldPaths: ['sku', 'quantity'],
    observedAt: '2026-09-17T01:00:00.000Z'
  };
}
