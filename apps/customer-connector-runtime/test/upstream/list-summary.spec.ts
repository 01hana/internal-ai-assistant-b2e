import { listSummaryOutputSchema, parseConnectorOperationManifestV1 } from '@ideaxpress/connector-runtime-contract';
import { OperationManifestRegistry } from '../../src/manifest/operation-manifest.registry';
import { BoundedJsonResponse } from '../../src/upstream/bounded-json-response';
import { ManifestResponseExtractor } from '../../src/upstream/response-extractor';
import { boundedArguments, getOperation, parsedManifest, PHASE5_LIMITS } from '../fixtures/phase5-manifests';

const ROW = {
  type: 'object', additionalProperties: false, required: ['recordNo', 'status'],
  properties: {
    recordNo: { type: 'string', maxLength: 32 },
    status: { type: 'string', maxLength: 16 },
    dueDate: { type: 'string', maxLength: 10, nullable: true },
    amount: { type: 'number' },
    internalNote: { type: 'string', maxLength: 64 }
  }
};

function summaryOperation(summary: Record<string, unknown> = {}, rowLimit = 500, limits: Record<string, number> = {}): Record<string, unknown> {
  return getOperation({
    operationKey: 'records.list',
    response: {
      validationProfile: 'FULL_CLOSED_SCHEMA_V1',
      acceptedHttpStatuses: [200], acceptedApplicationCodes: [0], applicationCodePointer: '/code', contentType: 'application/json',
      schema: {
        type: 'object', additionalProperties: false, required: ['code', 'data'],
        properties: { code: { type: 'integer' }, data: { type: 'array', maxItems: rowLimit, items: ROW } }
      },
      extraction: [],
      listSummary: {
        itemsPointer: '/data', maxItems: 2, fields: ['recordNo', 'status', 'dueDate'],
        groupCounts: ['status'], sortBy: { field: 'dueDate', order: 'asc' }, ...summary
      }
    },
    limits: { ...PHASE5_LIMITS, maxItems: rowLimit, ...limits }
  });
}

function prepared(operation = summaryOperation()) {
  const result = new OperationManifestRegistry([parsedManifest('records', [operation])])
    .prepare('records', 'records.list', '1.0.0', boundedArguments({ region: 'TW' }));
  if (!result.ok) throw new Error('fixture');
  return result.value;
}

const rows = [
  { recordNo: 'R-3', status: 'open', dueDate: '2026-12-12', amount: 3, internalNote: 'x' },
  { recordNo: 'R-1', status: 'late', dueDate: '2026-12-01', amount: 1, internalNote: 'x' },
  { recordNo: 'R-4', status: 'open', dueDate: null, amount: 4, internalNote: 'x' },
  { recordNo: 'R-2', status: 'open', dueDate: '2026-12-05', amount: 2, internalNote: 'x' }
];

const response = (body: unknown) => {
  const bytes = Buffer.from(JSON.stringify(body));
  return { statusCode: 200, headers: { 'content-type': 'application/json' }, body: { async *[Symbol.asyncIterator]() { yield bytes; } } };
};

describe('Feature 018 list summary', () => {
  it('returns the count, group counts and the first rows in order, with only the declared fields', () => {
    expect(new ManifestResponseExtractor().extract({ code: 0, data: rows }, prepared(), {})).toEqual({ ok: true, value: {
      totalCount: 4,
      truncated: true,
      items: [
        { recordNo: 'R-1', status: 'late', dueDate: '2026-12-01' },
        { recordNo: 'R-2', status: 'open', dueDate: '2026-12-05' }
      ],
      countsByStatus: [{ value: 'open', count: 3 }, { value: 'late', count: 1 }]
    } });
  });

  it('sorts descending with empty values last and reports an empty list', () => {
    const operation = prepared(summaryOperation({ maxItems: 4, sortBy: { field: 'dueDate', order: 'desc' }, groupCounts: undefined }));
    const result = new ManifestResponseExtractor().extract({ code: 0, data: rows }, operation, {});
    expect(result.ok && (result.value.items as { recordNo: string }[]).map((row) => row.recordNo)).toEqual(['R-3', 'R-2', 'R-1', 'R-4']);
    expect(new ManifestResponseExtractor().extract({ code: 0, data: [] }, operation, {}))
      .toEqual({ ok: true, value: { totalCount: 0, truncated: false, items: [] } });
  });

  it('fails closed when a grouped field has more distinct values than a summary may hold', () => {
    const many = Array.from({ length: 21 }, (_, index) => ({ recordNo: `R-${index}`, status: `s${index}` }));
    expect(new ManifestResponseExtractor().extract({ code: 0, data: many }, prepared(), {}))
      .toEqual({ ok: false, code: 'CONNECTOR_RESPONSE_INVALID' });
  });

  it('accepts more upstream rows than a plain response may carry, and reports a larger answer as too large', async () => {
    const reader = new BoundedJsonResponse();
    const within = Array.from({ length: 500 }, (_, index) => ({ recordNo: `R-${index}`, status: 'open' }));
    expect((await reader.read(response({ code: 0, data: within }), prepared())).ok).toBe(true);
    expect(await reader.read(response({ code: 0, data: [...within, within[0]] }), prepared()))
      .toEqual({ ok: false, code: 'CONNECTOR_RESPONSE_TOO_LARGE' });
    const huge = { statusCode: 200, headers: { 'content-type': 'application/json' }, body: { async *[Symbol.asyncIterator]() { yield Buffer.alloc(262_145, 0x20); } } };
    expect(await reader.read(huge, prepared())).toEqual({ ok: false, code: 'CONNECTOR_RESPONSE_TOO_LARGE' });
  });

  it('derives the closed output schema the Tool definition must describe', () => {
    const parsed = parsedManifest('records', [summaryOperation()]);
    expect(listSummaryOutputSchema(parsed.operations[0]!.response)).toMatchObject({
      type: 'object', required: ['totalCount', 'truncated', 'items', 'countsByStatus'],
      properties: [
        { name: 'totalCount' }, { name: 'truncated' },
        { name: 'items', schema: { type: 'array', maxItems: 2, items: { required: ['recordNo', 'status'] } } },
        { name: 'countsByStatus', schema: { type: 'array', maxItems: 20 } }
      ]
    });
  });

  it.each([
    ['too many rows returned', summaryOperation({ maxItems: 21 })],
    ['an unknown field', summaryOperation({ fields: ['recordNo', 'missing'] })],
    ['grouping by a decimal field', summaryOperation({ groupCounts: ['amount'] })],
    ['sorting by an unknown field', summaryOperation({ sortBy: { field: 'missing', order: 'asc' } })],
    ['a pointer that is not an array of objects', summaryOperation({ itemsPointer: '/code' })],
    ['an upstream row limit over the summary ceiling', summaryOperation({}, 1_001)],
    ['a manifest row limit over the summary ceiling', summaryOperation({}, 500, { maxItems: 1_001 })],
    ['extraction alongside the summary', { ...summaryOperation(), response: { ...(summaryOperation().response as object),
      extraction: [{ sourcePointer: '/code', targetField: 'code', conversion: 'integer' }] } }],
    ['declared pointers validation', { ...summaryOperation(), response: { ...(summaryOperation().response as object), validationProfile: 'DECLARED_POINTERS_V1' } }]
  ])('rejects a manifest with %s', (_name, operation) => {
    expect(parseConnectorOperationManifestV1({ version: '1', connectorKey: 'records', operations: [operation] }).ok).toBe(false);
  });

  describe('an upstream that pages (totalPointer)', () => {
    function pagedOperation(total: Record<string, unknown> = { type: 'integer', minimum: 0 }, summary: Record<string, unknown> = {}) {
      const operation = summaryOperation({ totalPointer: '/total', ...summary });
      const response = operation.response as { schema: { properties: Record<string, unknown>; required: string[] } };
      response.schema.properties.total = total;
      response.schema.required = [...response.schema.required, 'total'];
      return operation;
    }

    it('summarizes when the upstream total matches the rows it returned', async () => {
      const operation = prepared(pagedOperation());
      const bounded = await new BoundedJsonResponse().read(response({ code: 0, total: 4, data: rows }), operation);
      expect(bounded.ok).toBe(true);
      expect(new ManifestResponseExtractor().extract({ code: 0, total: 4, data: rows }, operation, {})).toMatchObject({ ok: true, value: { totalCount: 4 } });
    });

    it('refuses one page of a longer list instead of presenting it as complete', async () => {
      expect(await new BoundedJsonResponse().read(response({ code: 0, total: 230, data: rows }), prepared(pagedOperation())))
        .toEqual({ ok: false, code: 'CONNECTOR_RESPONSE_TOO_LARGE' });
    });

    it('rejects a total smaller than the rows returned', () => {
      expect(new ManifestResponseExtractor().extract({ code: 0, total: 2, data: rows }, prepared(pagedOperation()), {}))
        .toEqual({ ok: false, code: 'CONNECTOR_RESPONSE_INVALID' });
    });

    it.each([
      ['a text field', pagedOperation({ type: 'string', maxLength: 8 })],
      ['a nullable integer', pagedOperation({ type: 'integer', nullable: true })],
      ['a field inside the rows', summaryOperation({ totalPointer: '/data/0/amount' })],
      ['a missing field', summaryOperation({ totalPointer: '/missing' })]
    ])('rejects a total pointer to %s', (_name, operation) => {
      expect(parseConnectorOperationManifestV1({ version: '1', connectorKey: 'records', operations: [operation] }).ok).toBe(false);
    });
  });

  it('keeps large arrays to the summarized pointer only', () => {
    const operation = summaryOperation();
    const response = operation.response as { schema: { properties: Record<string, unknown>; required: string[] } };
    response.schema.properties.other = { type: 'array', maxItems: 200, items: { type: 'integer' } };
    expect(parseConnectorOperationManifestV1({ version: '1', connectorKey: 'records', operations: [operation] }).ok).toBe(false);
  });
});
