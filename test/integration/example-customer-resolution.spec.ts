import { readFileSync } from 'node:fs';
import { parseConnectorInvocationRequestV1, parseConnectorOperationManifestV1 } from '@ideaxpress/connector-runtime-contract';
import { OperationManifestRegistry } from '../../apps/customer-connector-runtime/src/manifest/operation-manifest.registry';
import { BoundedJsonResponse } from '../../apps/customer-connector-runtime/src/upstream/bounded-json-response';
import { ManifestResponseExtractor } from '../../apps/customer-connector-runtime/src/upstream/response-extractor';
import { CapabilityResolutionService } from '../../src/capabilities/capability-resolution.service';
import { AdapterResultProjectorService } from '../../src/connectors/adapter-result-projector.service';
import { LlmInputSanitizerService } from '../../src/permissions/llm-input-sanitizer.service';
import { ToolRegistryService } from '../../src/tools/tool-registry.service';
import type { RegisteredToolDefinition } from '../../src/tools/tool-registry.types';
import { dateRangeBounds } from '../../src/capabilities/capability-parameter-values';
import {
  exampleAdditionalTools, exampleContext, exampleManifestPaths, examplePackPaths, exampleProfile, exampleTools
} from '../support/example-customer.fixture';
import { createFeature011DirectHarness } from '../support/feature011-direct.fixture';

// The company-x customer repo example as delivered: its pack resolves natural-language questions to its Tool, and its
// manifest's extracted result projects through its Tool's Result Policy (what a customer following the example gets).
const TOOL_KEY = 'company-x.inventory.low-stock';
const LIST_TOOL_KEY = 'company-x.inventory.reorders';

const exampleTool = (key = TOOL_KEY): RegisteredToolDefinition => exampleTools().find((tool) => tool.key === key)!;

function exampleManifests() {
  return exampleManifestPaths().map((path) => {
    const parsed = parseConnectorOperationManifestV1(JSON.parse(readFileSync(path, 'utf8')));
    if (!parsed.ok) throw new Error('EXAMPLE_MANIFEST_INVALID');
    return parsed.value;
  });
}

async function resolver() {
  const harness = await createFeature011DirectHarness(examplePackPaths(), { additionalTools: exampleAdditionalTools() });
  return new CapabilityResolutionService(harness.registry, harness.semantic, harness.parameters, harness.binding, harness.audit);
}

describe('company-x customer repo example', () => {
  it.each([
    ['北倉有幾個品項低於安全庫存？', 'north'],
    ['南倉的低庫存品項有多少？', 'south']
  ])('resolves %s to the example Tool with warehouse %s', async (text, warehouse) => {
    const { customerId, integrationId, hostApp } = exampleContext();
    const service = await resolver();
    expect(await service.resolve({ scope: { customerId, integrationId, hostApp }, text })).toMatchObject({
      outcome: 'RESOLVED', capability: { capabilityKey: 'inventory.low-stock' }, parameters: { warehouse },
      toolCandidate: { key: TOOL_KEY, version: '1.0.0', arguments: { warehouse } }
    });
  });

  it('maps the Tool arguments to the upstream request and projects the extracted result through the Result Policy', async () => {
    const { context, connector } = exampleProfile();
    const manifests = exampleManifests();
    const invocation = parseConnectorInvocationRequestV1(Buffer.from(JSON.stringify({
      version: '1', requestId: 'req-example', remainingBudgetMs: 1000,
      trustedContext: { ...context, organizationId: 'org-1', actorId: 'actor-1', connectorKey: connector.key },
      operation: { key: TOOL_KEY, version: '1.0.0', arguments: { warehouse: 'north' } },
      connectorContextRef: `ccr_${'A'.repeat(43)}`
    })));
    if (!invocation.ok) throw new Error('EXAMPLE_INVOCATION_INVALID');
    const prepared = new OperationManifestRegistry(manifests).prepare(connector.key, TOOL_KEY, '1.0.0', invocation.value.operation.arguments);
    if (!prepared.ok) throw new Error('EXAMPLE_PREPARE_FAILED');
    expect(prepared.value.request).toEqual({ profile: 'GET_QUERY_V1', path: '/inventory/low-stock', query: [{ name: 'warehouse', value: 'north' }] });
    const bounded = await new BoundedJsonResponse().read({ statusCode: 200, headers: { 'content-type': 'application/json' },
      body: { async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ code: 0, lowStockItems: 7 })); } } }, prepared.value);
    if (!bounded.ok) throw new Error('EXAMPLE_RESPONSE_REJECTED');
    const extracted = new ManifestResponseExtractor().extract(bounded.value, prepared.value, { warehouse: 'north' });
    expect(extracted).toEqual({ ok: true, value: { metricKey: TOOL_KEY, lowStockItems: 7 } });
    if (!extracted.ok) return;
    const tool = exampleTool();
    const resultPolicy = new ToolRegistryService({} as never, {} as never).resolveResultPolicy(tool);
    expect(resultPolicy.allowed).toBe(true);
    const projection = new AdapterResultProjectorService(new LlmInputSanitizerService())
      .project({ tool, resultPolicy, rawResult: extracted.value, permissionScopes: tool.requiredPermissionScopes });
    expect(projection).toMatchObject({ projected: true, result: { facts: { metricKey: TOOL_KEY, lowStockItems: 7 } } });
  });

  // Feature 018 D8–D10: the list Tool takes a period (dates computed by the server) or an order number, never neither.
  it('resolves a period question to the list Tool with the dates of that period', async () => {
    const { customerId, integrationId, hostApp } = exampleContext();
    const expected = dateRangeBounds('next_week', new Date())!;
    expect(await (await resolver()).resolve({ scope: { customerId, integrationId, hostApp }, text: '下週會到貨的補貨單有哪些？' })).toMatchObject({
      outcome: 'RESOLVED', capability: { capabilityKey: 'inventory.reorders' }, parameters: { arrival: 'next_week' },
      toolCandidate: { key: LIST_TOOL_KEY, arguments: { arrivalFrom: expected.start, arrivalTo: expected.end } }
    });
  });

  it('resolves an order number to the list Tool and asks for a condition when there is none', async () => {
    const { customerId, integrationId, hostApp } = exampleContext();
    const service = await resolver();
    expect(await service.resolve({ scope: { customerId, integrationId, hostApp }, text: 'RO-1001 補貨單到哪了？' })).toMatchObject({
      outcome: 'RESOLVED', toolCandidate: { key: LIST_TOOL_KEY, arguments: { orderNo: 'RO-1001' } } });
    expect(await service.resolve({ scope: { customerId, integrationId, hostApp }, text: '補貨單有哪些？' })).toMatchObject({
      outcome: 'NEEDS_CLARIFICATION', reasonCode: 'MISSING_REQUIRED_FILTER', missingParameters: ['arrival', 'orderNo'] });
  });

  it('summarizes the upstream rows in the Connector and projects only the summary', async () => {
    const { connector } = exampleProfile();
    const args = { arrivalFrom: '2026-12-14', arrivalTo: '2026-12-20' };
    const prepared = new OperationManifestRegistry(exampleManifests()).prepare(connector.key, LIST_TOOL_KEY, '1.0.0', args as never);
    if (!prepared.ok) throw new Error('EXAMPLE_PREPARE_FAILED');
    expect(prepared.value.request).toEqual({ profile: 'GET_QUERY_V1', path: '/inventory/reorders',
      query: [{ name: 'arrival_from', value: '2026-12-14' }, { name: 'arrival_to', value: '2026-12-20' }] });
    const rows = Array.from({ length: 12 }, (_, index) => ({ orderNo: `RO-${1000 + index}`, sku: `SKU-${index}`,
      status: index < 9 ? 'shipped' : 'pending', arrivalDate: `2026-12-${String(20 - (index % 7)).padStart(2, '0')}`,
      quantity: index, supplierNote: 'internal' }));
    const bounded = await new BoundedJsonResponse().read({ statusCode: 200, headers: { 'content-type': 'application/json' },
      body: { async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ code: 0, total: 12, data: rows })); } } }, prepared.value);
    if (!bounded.ok) throw new Error('EXAMPLE_RESPONSE_REJECTED');
    // One page of a longer list (the upstream counts 30) is never summarized as if it were complete.
    expect(await new BoundedJsonResponse().read({ statusCode: 200, headers: { 'content-type': 'application/json' },
      body: { async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ code: 0, total: 30, data: rows })); } } }, prepared.value))
      .toEqual({ ok: false, code: 'CONNECTOR_RESPONSE_TOO_LARGE' });
    const extracted = new ManifestResponseExtractor().extract(bounded.value, prepared.value, args);
    if (!extracted.ok) throw new Error('EXAMPLE_EXTRACTION_FAILED');
    expect(extracted.value).toMatchObject({ totalCount: 12, truncated: true,
      countsByStatus: [{ value: 'shipped', count: 9 }, { value: 'pending', count: 3 }] });
    expect((extracted.value.items as unknown[]).length).toBe(10);
    expect(JSON.stringify(extracted.value)).not.toContain('internal');
    const tool = exampleTool(LIST_TOOL_KEY);
    const resultPolicy = new ToolRegistryService({} as never, {} as never).resolveResultPolicy(tool);
    const projection = new AdapterResultProjectorService(new LlmInputSanitizerService())
      .project({ tool, resultPolicy, rawResult: extracted.value, permissionScopes: tool.requiredPermissionScopes });
    expect(projection).toMatchObject({ projected: true, result: { facts: { totalCount: 12, truncated: true },
      fieldMetadata: { items: { itemLabels: { orderNo: '補貨單號' }, itemFields: { status: { valueLabels: { shipped: '已出貨' } } } } } } });
  });
});
