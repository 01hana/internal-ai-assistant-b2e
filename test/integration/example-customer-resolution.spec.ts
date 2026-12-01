import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseConnectorInvocationRequestV1, parseConnectorOperationManifestV1 } from '@internal-ai-assistant/connector-runtime-contract';
import { OperationManifestRegistry } from '../../apps/customer-connector-runtime/src/manifest/operation-manifest.registry';
import { BoundedJsonResponse } from '../../apps/customer-connector-runtime/src/upstream/bounded-json-response';
import { ManifestResponseExtractor } from '../../apps/customer-connector-runtime/src/upstream/response-extractor';
import { CapabilityResolutionService } from '../../src/capabilities/capability-resolution.service';
import { AdapterResultProjectorService } from '../../src/connectors/adapter-result-projector.service';
import { LlmInputSanitizerService } from '../../src/permissions/llm-input-sanitizer.service';
import { ToolRegistryService } from '../../src/tools/tool-registry.service';
import type { RegisteredToolDefinition } from '../../src/tools/tool-registry.types';
import { EXAMPLE_CUSTOMER_REPO, exampleContext, exampleManifestPaths, examplePackPaths, exampleProfile } from '../support/example-customer.fixture';
import { createFeature011DirectHarness } from '../support/feature011-direct.fixture';

// The company-x customer repo example as delivered: its pack resolves natural-language questions to its Tool, and its
// manifest's extracted result projects through its Tool's Result Policy (what a customer following the example gets).
const TOOL_KEY = 'company-x.inventory.low-stock';

function exampleTool(): RegisteredToolDefinition {
  const { requiredPermissions, ...tool } = JSON.parse(readFileSync(resolve(EXAMPLE_CUSTOMER_REPO, `tools/${TOOL_KEY}/1.0.0.json`), 'utf8')) as
    Omit<RegisteredToolDefinition, 'id' | 'key' | 'active' | 'requiredPermissionScopes'> & { requiredPermissions: string[] };
  return { ...tool, id: `example-${TOOL_KEY}`, key: tool.name, active: true, requiredPermissionScopes: requiredPermissions };
}

describe('company-x customer repo example', () => {
  it.each([
    ['北倉有幾個品項低於安全庫存？', 'north'],
    ['南倉的低庫存品項有多少？', 'south']
  ])('resolves %s to the example Tool with warehouse %s', async (text, warehouse) => {
    const { customerId, integrationId, hostApp } = exampleContext();
    const harness = await createFeature011DirectHarness(examplePackPaths(),
      { additionalTools: { [TOOL_KEY]: { customerId, tool: exampleTool() } } });
    const service = new CapabilityResolutionService(harness.registry, harness.semantic, harness.parameters, harness.binding, harness.audit);
    expect(await service.resolve({ scope: { customerId, integrationId, hostApp }, text })).toMatchObject({
      outcome: 'RESOLVED', capability: { capabilityKey: 'inventory.low-stock' }, parameters: { warehouse },
      toolCandidate: { key: TOOL_KEY, version: '1.0.0', arguments: { warehouse } }
    });
  });

  it('maps the Tool arguments to the upstream request and projects the extracted result through the Result Policy', async () => {
    const { context, connector } = exampleProfile();
    const manifests = exampleManifestPaths().map((path) => {
      const parsed = parseConnectorOperationManifestV1(JSON.parse(readFileSync(path, 'utf8')));
      if (!parsed.ok) throw new Error('EXAMPLE_MANIFEST_INVALID');
      return parsed.value;
    });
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
});
