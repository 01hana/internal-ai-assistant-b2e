import { parseConnectorInvocationRequestV1, parseConnectorOperationManifestV1 } from '@internal-ai-assistant/connector-runtime-contract';
import { OperationManifestRegistry } from '../../apps/customer-connector-runtime/src/manifest/operation-manifest.registry';
import { BoundedJsonResponse } from '../../apps/customer-connector-runtime/src/upstream/bounded-json-response';
import { ManifestResponseExtractor } from '../../apps/customer-connector-runtime/src/upstream/response-extractor';
import { AdapterResultProjectorService } from '../../src/connectors/adapter-result-projector.service';
import { LlmInputSanitizerService } from '../../src/permissions/llm-input-sanitizer.service';
import { approvedOutputSummary } from '../../src/query-understanding/tool-capability-summary';
import { ToolRegistryService } from '../../src/tools/tool-registry.service';
import {
  PERIOD_DASHBOARD_FIELD_PATH_COUNT, PERIOD_DASHBOARD_SCOPE, periodDashboardManifest, periodDashboardMetricNames,
  periodDashboardPeriods, periodDashboardResponse, periodDashboardTool, periodDashboardToolKey
} from '../support/synthetic-period-dashboard.fixture';

// Fixed-period structured dashboard operations end to end: manifest request, closed response schema,
// structured extraction and Result Policy projection (moved from the Shinmone KPIStats Demo contract test).
const parsed = parseConnectorOperationManifestV1(periodDashboardManifest);
const registry = new ToolRegistryService({} as never, {} as never);
const projector = new AdapterResultProjectorService(new LlmInputSanitizerService());
const today = periodDashboardPeriods[0];

function boundedArguments(arguments_: Record<string, unknown>) {
  const invocation = parseConnectorInvocationRequestV1(Buffer.from(JSON.stringify({
    version: '1', requestId: 'req-dashboard', remainingBudgetMs: 1000,
    trustedContext: { customerId: 'customer-a', integrationId: 'integration-erp', hostApp: 'erp',
      organizationId: 'org-a', actorId: 'actor-a', connectorKey: 'business', connectorInstanceId: 'dashboard-instance' },
    operation: { key: periodDashboardToolKey(today.suffix), version: '1.0.0', arguments: arguments_ },
    connectorContextRef: `ccr_${'A'.repeat(43)}`
  })));
  if (!invocation.ok) throw new Error('DASHBOARD_INVOCATION_INVALID');
  return invocation.value.operation.arguments;
}

function wire(value: unknown, statusCode = 200) {
  return { statusCode, headers: { 'content-type': 'application/json' },
    body: { async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(value)); } } };
}

function operations() {
  if (!parsed.ok) throw new Error('DASHBOARD_MANIFEST_INVALID');
  return new OperationManifestRegistry([parsed.value]);
}

describe('synthetic fixed-period dashboard contracts', () => {
  it.each(periodDashboardPeriods)('uses an exact, fixed $wire period and projects every approved metric', async (period) => {
    const prepared = operations().prepare('business', periodDashboardToolKey(period.suffix), '1.0.0', boundedArguments({}));
    if (!prepared.ok) throw new Error('DASHBOARD_PREPARE_FAILED');
    expect(prepared.value.request).toEqual({ profile: 'GET_QUERY_V1', path: '/dashboard/period-stats',
      query: [{ name: 'Period', value: period.wire }] });
    const payload = periodDashboardResponse(period.wire);
    const bounded = await new BoundedJsonResponse().read(wire(payload), prepared.value);
    if (!bounded.ok) throw new Error('DASHBOARD_RESPONSE_REJECTED');
    const extracted = new ManifestResponseExtractor().extract(bounded.value, prepared.value, {});
    expect(extracted).toEqual({ ok: true, value: { Data: payload.Data } });
    if (!extracted.ok) return;
    const tool = periodDashboardTool(period);
    const resultPolicy = registry.resolveResultPolicy(tool);
    expect(resultPolicy.allowed).toBe(true);
    const projection = projector.project({ tool, resultPolicy, rawResult: extracted.value, permissionScopes: [PERIOD_DASHBOARD_SCOPE] });
    if (!projection.projected) throw new Error('DASHBOARD_PROJECTION_REJECTED');
    for (const name of periodDashboardMetricNames) expect(projection.result.facts.Data).toHaveProperty(name, payload.Data[name]);
    expect(projection.result.facts.Data).toHaveProperty('Period', period.wire);
    expect(projection.result.fieldPaths).toHaveLength(PERIOD_DASHBOARD_FIELD_PATH_COUNT);
    expect(JSON.stringify(projection.result)).not.toContain('ExecutionTime');
    expect(JSON.stringify(projection.result)).not.toContain('Message');
  });

  it('rejects unapproved arguments, unknown fields, missing data, null data and upstream errors', async () => {
    const registered = operations();
    expect(registered.prepare('business', periodDashboardToolKey(today.suffix), '1.0.0', boundedArguments({ Period: 'thisMonth' })).ok).toBe(false);
    expect(registered.prepare('business', periodDashboardToolKey('unknown'), '1.0.0', boundedArguments({})).ok).toBe(false);
    const prepared = registered.prepare('business', periodDashboardToolKey(today.suffix), '1.0.0', boundedArguments({}));
    if (!prepared.ok) throw new Error('DASHBOARD_PREPARE_FAILED');
    const valid = periodDashboardResponse('today');
    for (const payload of [
      { ...valid, Data: { ...valid.Data, UnknownMetric: { Current: 1 } } },
      { ...valid, Data: null },
      { ...valid, Data: { ...valid.Data, OpenOrders: undefined } },
      { ...valid, Data: { ...valid.Data, OpenOrders: { ...valid.Data.OpenOrders, Current: null } } },
      { ...valid, Data: { ...valid.Data, ReturnedOrders: { ...valid.Data.ReturnedOrders, Trend: 1 } } }
    ]) {
      expect(await new BoundedJsonResponse().read(wire(payload), prepared.value)).toEqual({ ok: false, code: 'CONNECTOR_RESPONSE_INVALID' });
    }
    expect(await new BoundedJsonResponse().read(wire(valid, 403), prepared.value)).toEqual({ ok: false, code: 'CONNECTOR_UPSTREAM_AUTH_FAILED' });
    expect(await new BoundedJsonResponse().read(wire({ ...valid, Code: 500 }), prepared.value)).toEqual({ ok: false, code: 'CONNECTOR_RESPONSE_INVALID' });
  });

  it('keeps output metadata bounded and applies the existing Result Policy', () => {
    const tool = periodDashboardTool(today);
    const resultPolicy = registry.resolveResultPolicy(tool);
    if (!resultPolicy.allowed) throw new Error('DASHBOARD_RESULT_POLICY_INVALID');
    const summary = approvedOutputSummary(tool, resultPolicy.policy, [PERIOD_DASHBOARD_SCOPE]);
    expect(summary.length).toBeLessThanOrEqual(32);
    expect(Buffer.byteLength(JSON.stringify(summary), 'utf8')).toBeLessThanOrEqual(2048);
    expect(JSON.stringify(summary)).not.toContain('ExecutionTime');
    expect(JSON.stringify(summary)).not.toContain('Message');
  });

  it('rejects an incomplete structured wire contract rather than silently accepting extra data', () => {
    const invalid = structuredClone(periodDashboardManifest);
    (invalid.operations[0].response as { validationProfile: string }).validationProfile = 'DECLARED_POINTERS_V1';
    expect(parseConnectorOperationManifestV1(invalid)).toEqual({ ok: false, code: 'CONNECTOR_REQUEST_INVALID' });
  });
});
