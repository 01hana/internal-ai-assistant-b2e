// HTTP, SSE and History behaviour of fixed-period dashboard Tools on synthetic data (origin: design appendix A).
import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConnectorInvocationRequestV1, parseConnectorOperationManifestV1 } from '@ideaxpress/connector-runtime-contract';
import { OperationManifestRegistry } from '../../apps/customer-connector-runtime/src/manifest/operation-manifest.registry';
import { BoundedJsonResponse } from '../../apps/customer-connector-runtime/src/upstream/bounded-json-response';
import { ManifestResponseExtractor } from '../../apps/customer-connector-runtime/src/upstream/response-extractor';
import type { DataAdapter, DataAdapterCompatibilityInput, DataAdapterExecuteInput } from '../../src/connectors/data-adapter.interface';
import type { ConnectorExecuteResult, ConnectorToolDefinition, DependencyStatus } from '../../src/connectors/connector-adapter.interface';
import { MockConnectorAdapter } from '../../src/connectors/mock/mock-connector.adapter';
import { LlmExecutionService } from '../../src/llm/llm-execution.service';
import { ConversationContextLoaderService } from '../../src/assistant/conversation/conversation-context-loader.service';
import { AssistantSessionService } from '../../src/assistant/session/assistant-session.service';
import { createCustomerScopeFromHostIntegrationContext } from '../../src/host-integration/host-integration-request.factory';
import { createAuthorizedInternalIdentityHeaders, createUs1TestAppWithState, parseSseResponse,
  type Us1TestState } from '../support/us1-test-app.helper';
import { DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE } from '../support/internal-identity-jwt.helper';
import {
  PERIOD_DASHBOARD_SCOPE, type PeriodDashboardMetric, periodDashboardDataFromPrompt, periodDashboardManifest, periodDashboardMetricNames,
  periodDashboardMetrics, periodDashboardOutputSchema,
  periodDashboardPeriods, periodDashboardResponse
} from '../support/synthetic-period-dashboard.fixture';

const metadata = { provider: 'stub', model: 'synthetic-dashboard', fallbackUsed: false };
const DASHBOARD_PACK = 'test/fixtures/capability-packs/customer-a-dashboard-periods.v1.json';
// Feature 019 D4: a test may load the dashboard pack with its period declaring `whenUnspecified`.
let dashboardPack = DASHBOARD_PACK;
const permission = PERIOD_DASHBOARD_SCOPE;

class PeriodDashboardAdapter implements DataAdapter {
  readonly key = 'business';
  readonly metadata = { adapterKey: 'business', sourceSystem: 'synthetic-dashboard-api',
    supportedHostApps: ['erp'], supportedCapabilities: periodDashboardPeriods.map((period) => `synthetic.dashboard.period.${period.suffix}`) };
  readonly calls: string[] = [];
  responseOverride: unknown;
  statusCode = 200;

  listTools(): ConnectorToolDefinition[] {
    return periodDashboardPeriods.map((period) => ({ key: `synthetic.dashboard.period.${period.suffix}`,
      name: `Synthetic dashboard ${period.wire}`, description: 'Read approved synthetic dashboard statistics.',
      operation: 'read', riskLevel: 'low', inputSchema: { type: 'object', properties: {}, required: [] },
      outputSchema: {}, requiredPermissionScopes: [permission] }));
  }

  isCompatible(input: DataAdapterCompatibilityInput) {
    return { compatible: input.host.hostApp === 'erp' &&
      periodDashboardPeriods.some((period) => input.tool.key === `synthetic.dashboard.period.${period.suffix}`) &&
      input.operation.canonicalToolKey === input.tool.key && input.operation.schemaVersion === input.tool.version };
  }

  async healthCheck(): Promise<DependencyStatus> {
    return { dependency: 'synthetic-dashboard-api', status: 'healthy', checkedAt: '2026-10-28T00:00:00Z' };
  }

  async execute(input: DataAdapterExecuteInput): Promise<ConnectorExecuteResult> {
    const fail = (code: string): ConnectorExecuteResult => ({ toolKey: input.toolKey, status: 'failed',
      error: { code, message: 'Synthetic dashboard operation rejected.' } });
    if (input.requestId !== input.host.requestId || input.actorId !== input.host.actorId ||
      input.organizationId !== input.host.organizationId || input.toolKey !== input.operation.canonicalToolKey) {
      return fail('SYNTHETIC_IDENTITY_MISMATCH');
    }
    const manifest = parseConnectorOperationManifestV1(periodDashboardManifest);
    if (!manifest.ok) return fail('SYNTHETIC_MANIFEST_INVALID');
    const invocation = parseConnectorInvocationRequestV1(Buffer.from(JSON.stringify({
      version: '1', requestId: input.requestId, remainingBudgetMs: 1000,
      trustedContext: { customerId: input.host.customerId, integrationId: input.host.integrationId,
        hostApp: input.host.hostApp, organizationId: input.host.organizationId, actorId: input.host.actorId,
        connectorKey: 'business', connectorInstanceId: 'demo-instance' },
      operation: { key: input.toolKey, version: input.operation.schemaVersion, arguments: input.operation.arguments },
      connectorContextRef: `ccr_${'A'.repeat(43)}`
    })));
    if (!invocation.ok) return fail('SYNTHETIC_INVOCATION_INVALID');
    const operation = new OperationManifestRegistry([manifest.value]).prepare('business', input.toolKey,
      input.operation.schemaVersion, invocation.value.operation.arguments);
    if (!operation.ok || operation.value.request.profile !== 'GET_QUERY_V1') return fail('SYNTHETIC_OPERATION_INVALID');
    const period = periodDashboardPeriods.find((entry) => entry.suffix === input.toolKey.split('.').at(-1));
    if (!period || operation.value.request.query.length !== 1 ||
      operation.value.request.query[0]?.name !== 'Period' ||
      operation.value.request.query[0]?.value !== period.wire || Object.keys(input.operation.arguments).length !== 0) {
      return fail('SYNTHETIC_PERIOD_MISMATCH');
    }
    this.calls.push(period.wire);
    const payload = this.responseOverride ?? periodDashboardResponse(period.wire);
    const bounded = await new BoundedJsonResponse().read({ statusCode: this.statusCode,
      headers: { 'content-type': 'application/json' },
      body: { async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(payload)); } }
    }, operation.value);
    if (!bounded.ok) return fail(bounded.code);
    const extracted = new ManifestResponseExtractor().extract(bounded.value, operation.value, input.operation.arguments);
    return extracted.ok ? { toolKey: input.toolKey, status: 'succeeded', data: { ...extracted.value } }
      : fail(extracted.code);
  }
}

class IsolatedInventoryAdapter implements DataAdapter {
  readonly key = 'business';
  readonly metadata = { adapterKey: 'business', sourceSystem: 'synthetic-customer-b-inventory',
    supportedHostApps: ['erp'], supportedCapabilities: ['demo.customer-b.inventory.snapshot'] };
  readonly calls: string[] = [];
  listTools(): ConnectorToolDefinition[] { return [{ key: 'demo.customer-b.inventory.snapshot', name: 'Synthetic inventory',
    description: 'Read synthetic stock snapshot.', operation: 'read', riskLevel: 'low',
    inputSchema: { required: [] }, outputSchema: {}, requiredPermissionScopes: ['inventory:read'] }]; }
  isCompatible(input: DataAdapterCompatibilityInput) { return { compatible: input.host.customerId === 'customer-b' &&
    input.tool.key === 'demo.customer-b.inventory.snapshot' && input.operation.canonicalToolKey === input.tool.key }; }
  async healthCheck(): Promise<DependencyStatus> { return { dependency: 'synthetic-customer-b-inventory',
    status: 'healthy', checkedAt: '2026-10-28T00:00:00Z' }; }
  async execute(input: DataAdapterExecuteInput): Promise<ConnectorExecuteResult> {
    if (input.host.customerId !== 'customer-b' || input.toolKey !== 'demo.customer-b.inventory.snapshot' ||
      Object.keys(input.operation.arguments).length !== 0 || input.actorId !== input.host.actorId) {
      return { toolKey: input.toolKey, status: 'failed', error: { code: 'SCOPE_OR_ARGUMENT_INVALID', message: 'Rejected.' } };
    }
    this.calls.push(input.requestId);
    return { toolKey: input.toolKey, status: 'succeeded', data: { Data: {
      CurrentStock: 47, AvailableStock: 39, SourceKey: 'inventory-snapshot' } } };
  }
}

describe('synthetic period dashboard through HTTP, SSE and History', () => {
  const previousMode = process.env.ASSISTANT_LLM_TOOL_SELECTION_ENABLED;
  let app: INestApplication;
  let state: Us1TestState;
  let llm: LlmExecutionService;
  let adapter: PeriodDashboardAdapter;
  let inventoryAdapter: IsolatedInventoryAdapter;

  const claims = { ...DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE.canonicalClaims.customerA,
    permission_scopes: [...DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE.canonicalClaims.customerA.permission_scopes, permission] };

  beforeEach(async () => {
    process.env.ASSISTANT_LLM_TOOL_SELECTION_ENABLED = 'true';
    adapter = new PeriodDashboardAdapter();
    inventoryAdapter = new IsolatedInventoryAdapter();
    ({ app, state } = await createUs1TestAppWithState({
      capabilityPackPaths: [dashboardPack,
        'test/fixtures/capability-packs/customer-b-context-isolation.v1.json'],
      augmentStateBeforeInit: (fixture) => {
        const prototype = fixture.toolDefinitions.find((item) => item.name === 'mock.orders.status.lookup');
        if (!prototype) throw new Error('DEMO_TOOL_PROTOTYPE_MISSING');
        for (const period of periodDashboardPeriods) {
          const definition = structuredClone(prototype);
          definition.id = `dashboard-period-${period.suffix}`;
          definition.name = `synthetic.dashboard.period.${period.suffix}`;
          definition.description = 'Read approved synthetic dashboard data: OpenOrders 未出貨訂單、ShippedOrders 已出貨訂單、' +
            'ReturnedOrders 退貨訂單、OnTimeRate 準時出貨率；含 Current 本期、Previous 前期、Change 差值、' +
            'ChangePercentage 相對變化百分比、Trend 方向、LastUpdated 與 Period。';
          definition.connectorKey = 'business';
          definition.requiredPermissions = [permission];
          definition.inputSchema = { type: 'object', properties: {}, required: [], additionalProperties: false };
          definition.outputSchema = periodDashboardOutputSchema(period.wire);
          fixture.toolDefinitions.push(definition);
          fixture.customerToolPolicies.push({ customerId: 'customer-a', toolDefinitionId: definition.id,
            enabled: true, requiredRoles: [], requiredPermissionScopes: [] });
        }
        const bDefinition = structuredClone(prototype);
        bDefinition.id = 'demo-customer-b-inventory';
        bDefinition.name = 'demo.customer-b.inventory.snapshot';
        bDefinition.description = 'Read approved CurrentStock 現量 and AvailableStock 可用量.';
        bDefinition.connectorKey = 'business';
        bDefinition.requiredPermissions = ['inventory:read'];
        bDefinition.inputSchema = { type: 'object', properties: {}, required: [], additionalProperties: false };
        bDefinition.outputSchema = { type: 'object', additionalProperties: false, required: ['Data'],
          properties: { Data: { type: 'object', additionalProperties: false,
            required: ['CurrentStock', 'AvailableStock', 'SourceKey'], properties: {
              CurrentStock: { type: 'number', description: '庫存現量' },
              AvailableStock: { type: 'number', description: '庫存可用量' },
              SourceKey: { type: 'string', description: '合成來源識別' }
            } } },
          'x-assistant-result-policy': { version: '1', allowedFieldPaths: ['Data', 'Data.SourceKey'], deniedFieldPaths: [],
            permissionMasks: [], limits: { maxDepth: 3, maxItems: 10, maxStringLength: 128,
              maxTotalBytes: 1024 }, evidenceSafeProvenanceFields: ['Data.SourceKey'] } };
        fixture.toolDefinitions.push(bDefinition);
        fixture.customerToolPolicies.push({ customerId: 'customer-b', toolDefinitionId: bDefinition.id,
          enabled: true, requiredRoles: [], requiredPermissionScopes: [] });
      },
      dataAdapterRegistrationsFactory: ({ mockRegistrations }) => [...mockRegistrations,
        { adapter, connectorKey: 'business', customerId: 'customer-a', integrationId: 'integration-erp',
          hostApp: 'erp', active: true },
        { adapter: inventoryAdapter, connectorKey: 'business', customerId: 'customer-b',
          integrationId: 'integration-erp', hostApp: 'erp', active: true }]
    }));
    llm = app.get(LlmExecutionService, { strict: false });
    jest.spyOn(llm, 'generateAnswer').mockRejectedValue(new Error('UNEXPECTED_LIVE_SELECTION'));
    jest.spyOn(llm, 'streamAnswer').mockImplementation(async function* () {
      yield { type: 'text_delta', text: '' };
      throw new Error('UNEXPECTED_LIVE_GENERATION');
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.close();
    if (previousMode === undefined) delete process.env.ASSISTANT_LLM_TOOL_SELECTION_ENABLED;
    else process.env.ASSISTANT_LLM_TOOL_SELECTION_ENABLED = previousMode;
  });

  function stubSelection(suffix: string, canonical: string) {
    jest.mocked(llm.generateAnswer).mockResolvedValue({
      content: JSON.stringify({ decision: 'select', subjectScope: 'current', toolKey: `synthetic.dashboard.period.${suffix}`,
        toolVersion: '1.0.0', parameters: { timeRange: canonical }, arguments: {} }),
      finishReason: 'stop', metadata
    });
  }

  function stubGroundedAnswer(name: PeriodDashboardMetric) {
    jest.mocked(llm.streamAnswer).mockImplementation(async function* (input) {
      const content = input.messages.find((message) => message.role === 'tool')?.content;
      const parsed = periodDashboardDataFromPrompt(content) ? { Data: periodDashboardDataFromPrompt(content)! } : undefined;
      const citation = input.instructions?.split('allowedCitations=')[1]?.trim();
      if (!parsed || !citation) throw new Error('DEMO_EVIDENCE_NOT_IN_GENERATION');
      yield { type: 'text_delta', text: `${name} 本期 ${parsed.Data[name].Current}。 [${citation}]` };
      yield { type: 'completed', finishReason: 'stop', metadata };
    });
  }

  async function ask(message: string, requestId: string, permissionScopes = claims.permission_scopes) {
    const response = await request(app.getHttpServer()).post('/api/v1/assistant/sessions/session-owned-001/messages')
      .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
        claims: { ...claims, permission_scopes: permissionScopes }, requestId
      })).send({ message, pageContext: { module: 'dashboard' } });
    return { response, events: parseSseResponse(response.text) };
  }

  it.each([
    ['今天未出貨訂單有多少？', periodDashboardPeriods[0], 'OpenOrders'],
    ['今天出貨了幾筆訂單？', periodDashboardPeriods[0], 'ShippedOrders'],
    ['本週退貨訂單有多少？', periodDashboardPeriods[1], 'ReturnedOrders'],
    ['這個月的準時出貨率是多少？', periodDashboardPeriods[2], 'OnTimeRate']
  ] as const)('passes approved %s through exact period and every-metric Evidence', async (question, period, name) => {
    stubSelection(period.suffix, period.canonical);
    stubGroundedAnswer(name);
    const requestId = `demo-${period.suffix}-${name}`;
    const { response, events } = await ask(question, requestId);
    expect(response.status).toBe(200);
    expect(state.auditEvents.find((item) => item.requestId === requestId && item.eventType === 'llm_tool_selection_completed')?.metadata)
      .toEqual(expect.objectContaining({ reason: 'SELECTED', modelCalled: true,
        toolKey: `synthetic.dashboard.period.${period.suffix}` }));
    const selectionInput = JSON.parse(jest.mocked(llm.generateAnswer).mock.calls[0]?.[0].messages[0]?.content ?? '{}') as
      { tools: Array<{ description: string }> };
    expect(selectionInput.tools).toHaveLength(3);
    for (const metricName of periodDashboardMetricNames) {
      expect(selectionInput.tools.map((item) => item.description).join(' ')).toContain(metricName);
    }
    expect(JSON.stringify(selectionInput)).not.toContain('/dashboard/period-stats');
    expect(JSON.stringify(selectionInput)).not.toContain('synthetic-dashboard-bearer-v1');
    expect(adapter.calls).toEqual([period.wire]);
    expect(state.toolCalls.find((item) => item.requestId === requestId)).toEqual(expect.objectContaining({ status: 'success' }));
    const evidence = state.evidenceRefs.find((item) => item.requestId === requestId);
    if (!evidence) throw new Error(`DEMO_EVIDENCE_MISSING:${JSON.stringify({
      events: events.map((event) => event.event),
      audits: state.auditEvents.filter((item) => item.requestId === requestId &&
        ['grounded_retrieval_lane_rejected', 'grounded_retrieval_coverage_evaluated'].includes(item.eventType))
        .map((item) => ({ type: item.eventType, metadata: item.metadata })),
      tool: state.toolCalls.filter((item) => item.requestId === requestId).map((item) => ({ status: item.status,
        executionStatus: item.executionStatus, errorCode: item.errorCode }))
    })}`);
    expect(evidence).toBeDefined();
    const fields = (evidence?.summary as { fields: { Data: Record<string, unknown> } })?.fields;
    for (const metricName of periodDashboardMetricNames) expect(fields.Data).toHaveProperty(metricName);
    expect(fields.Data.Period).toBe(period.wire);
    const answer = events.find((event) => event.event === 'final')?.data.data.answer as string;
    if (!answer) throw new Error(`DEMO_ANSWER_MISSING:${JSON.stringify({ events: events.map((event) => event.event),
      audits: state.auditEvents.filter((item) => item.requestId === requestId).map((item) => ({
        type: item.eventType, metadata: ['answer_generated', 'grounded_retrieval_lane_rejected'].includes(item.eventType)
          ? item.metadata : undefined })) })}`);
    expect(answer).toContain(String(periodDashboardResponse(period.wire).Data[name].Current));
    expect(events.filter((event) => event.event === 'answer_delta').map((event) => event.data.data.delta).join(''))
      .toBe(answer);
    expect(events.find((event) => event.event === 'final')?.data.data.evidenceRefs).toEqual([evidence?.id]);
    expect(state.messages.find((item) => item.requestId === requestId && item.role === 'assistant')?.content).toBe(answer);
    const history = await request(app.getHttpServer()).get('/api/v1/assistant/sessions/session-owned-001/messages')
      .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
        claims, requestId: `${requestId}-history`
      }));
    expect(history.status).toBe(200);
    expect(history.body.data.messages).toEqual(expect.arrayContaining([expect.objectContaining({ content: answer })]));
    expect(JSON.stringify(events)).not.toContain('ExecutionTime');
  });

  it.each(['comparison', 'rate', 'summary'] as const)('keeps %s grounded in the same approved response', async (kind) => {
    stubSelection('monthly', 'this_month');
    jest.mocked(llm.streamAnswer).mockImplementation(async function* (input) {
      const content = input.messages.find((message) => message.role === 'tool')?.content;
      const data = periodDashboardDataFromPrompt(content);
      const citation = input.instructions?.split('allowedCitations=')[1]?.trim();
      if (!data || !citation) throw new Error('DEMO_EVIDENCE_NOT_IN_GENERATION');
      const answer = kind === 'comparison'
        ? `未出貨訂單本期 ${data.OpenOrders.Current} 筆，前期 ${data.OpenOrders.Previous} 筆，差 ${data.OpenOrders.Change} 筆，` +
          `相對變化 ${data.OpenOrders.ChangePercentage}%，方向 ${data.OpenOrders.Trend}。`
        : kind === 'rate'
          ? `準時出貨率本期 ${data.OnTimeRate.Current}%，前期 ${data.OnTimeRate.Previous}%，` +
            `差 ${data.OnTimeRate.Change} 個百分點；相對變化 ${data.OnTimeRate.ChangePercentage}%。`
          : periodDashboardMetricNames.map((name) => `${name} ${data[name].Current}`).join('、') + '。';
      yield { type: 'text_delta', text: `${answer} [${citation}]` };
      yield { type: 'completed', finishReason: 'stop', metadata };
    });
    const requestId = `demo-${kind}`;
    const { events } = await ask(kind === 'comparison' ? '本月未出貨訂單比前期多還是少？'
      : kind === 'rate' ? '比較本月與前期準時出貨率。' : '摘要本月訂單統計。', requestId);
    const evidence = state.evidenceRefs.find((item) => item.requestId === requestId);
    expect(evidence).toBeDefined();
    const data = (evidence?.summary as { fields: { Data: ReturnType<typeof periodDashboardResponse>['Data'] } })?.fields.Data;
    expect(data).toEqual(periodDashboardResponse('thisMonth').Data);
    const answer = events.find((event) => event.event === 'final')?.data.data.answer as string;
    expect(answer).toContain(String(kind === 'rate' ? data.OnTimeRate.Change : data.OpenOrders.Current));
    // Feature 018 D5: metric field names in the model output reach the user by their labels.
    if (kind === 'summary') {
      for (const name of periodDashboardMetricNames) {
        expect(answer).toContain(periodDashboardMetrics[name]);
        expect(answer).not.toContain(name);
      }
    }
    expect(events.filter((event) => event.event === 'answer_delta').map((event) => event.data.data.delta).join(''))
      .toBe(answer);
    expect(events.find((event) => event.event === 'final')?.data.data.evidenceRefs).toEqual([evidence?.id]);
  });

  it('rejects a model-selected period that does not match its exact Binding', async () => {
    stubSelection('today', 'this_month');
    const { response } = await ask('這個月未出貨訂單有多少？', 'demo-period-mismatch');
    expect(response.status).toBe(200);
    expect(adapter.calls).toHaveLength(0);
    expect(state.toolCalls.filter((item) => item.requestId === 'demo-period-mismatch')).toHaveLength(0);
  });

  it.each([
    ['昨天未出貨訂單有多少？', 'today', 'today'],
    ['上週未出貨訂單有多少？', 'weekly', 'this_week'],
    ['上個月未出貨訂單有多少？', 'monthly', 'this_month']
  ])('never executes a valid but wrong-period Tool for %s', async (question, suffix, canonical) => {
    stubSelection(suffix, canonical);
    const requestId = `demo-explicit-period-${suffix}`;
    const { response, events } = await ask(question, requestId);
    expect(response.status).toBe(200);
    // Feature 018 D3: no dashboard binding provides the named period, so the model is not asked and the answer says so.
    expect(events.find((event) => event.event === 'final')?.data.data.answer)
      .toContain('目前沒有能查詢這個期間的資料');
    expect(adapter.calls).toHaveLength(0);
    expect(state.toolCalls.filter((item) => item.requestId === requestId)).toHaveLength(0);
    expect(state.evidenceRefs.filter((item) => item.requestId === requestId)).toHaveLength(0);
    expect(state.auditEvents.find((item) => item.requestId === requestId &&
      item.eventType === 'llm_tool_selection_completed')?.metadata).toEqual(expect.objectContaining({
      modelCalled: false, reason: 'UNSUPPORTED_PERIOD' }));
  });

  it('does not answer a two-period comparison using a one-period Tool', async () => {
    stubSelection('weekly', 'this_week');
    const requestId = 'demo-two-period-comparison';
    const { response, events } = await ask('本週跟上週訂單筆數相比呢？', requestId);
    expect(response.status).toBe(200);
    // Feature 018 D4: no binding declares this comparison, so it is refused with a suggestion to ask separately.
    expect(events.find((event) => event.event === 'final')?.data.data.answer).toContain('請分開詢問');
    expect(adapter.calls).toHaveLength(0);
    expect(state.toolCalls.filter((item) => item.requestId === requestId)).toHaveLength(0);
    expect(state.evidenceRefs.filter((item) => item.requestId === requestId)).toHaveLength(0);
    expect(state.auditEvents.find((item) => item.requestId === requestId &&
      item.eventType === 'llm_tool_selection_completed')?.metadata).toEqual(expect.objectContaining({
      modelCalled: false, reason: 'UNSUPPORTED_COMPARISON' }));
  });

  it.each([
    ['那本週呢？', 'weekly', 'this_week', 'thisWeek'],
    ['那這個月呢？', 'monthly', 'this_month', 'thisMonth']
  ])('allows a verified follow-up to move from today to %s', async (question, suffix, canonical, wire) => {
    stubGroundedAnswer('OpenOrders');
    stubSelection('today', 'today');
    await ask('今天未出貨訂單有多少？', 'demo-followup-period-first');
    stubSelection(suffix, canonical);
    const requestId = `demo-followup-period-${suffix}`;
    const { response, events } = await ask(question, requestId);
    expect(response.status).toBe(200);
    expect(adapter.calls).toEqual(['today', wire]);
    expect(state.toolCalls.filter((item) => item.requestId === requestId)).toHaveLength(1);
    expect(state.evidenceRefs.filter((item) => item.requestId === requestId)).toHaveLength(1);
    expect(events.find((event) => event.event === 'final')?.data.data.answer)
      .toContain(String(periodDashboardResponse(wire as 'thisWeek' | 'thisMonth').Data.OpenOrders.Current));
  });

  it('does not offer or execute a dashboard Tool without its permission', async () => {
    const selector = jest.mocked(llm.generateAnswer);
    const { response } = await ask('今天未出貨訂單有多少？', 'demo-no-permission', []);
    expect(response.status).toBe(200);
    expect(selector).not.toHaveBeenCalled();
    expect(adapter.calls).toHaveLength(0);
    expect(state.evidenceRefs.filter((item) => item.requestId === 'demo-no-permission')).toHaveLength(0);
  });

  it('rejects a model-selected side-effect Tool outside the dashboard capability and read-only registry', async () => {
    jest.mocked(llm.generateAnswer).mockResolvedValue({
      content: JSON.stringify({ decision: 'select', subjectScope: 'current', toolKey: 'mock.orders.status.update',
        toolVersion: '1.0.0', parameters: {}, arguments: { entityId: 'SO-10001' } }),
      finishReason: 'stop', metadata
    });
    const beforeToolCalls = state.toolCalls.length;
    const beforeDrafts = state.actionDrafts.length;
    const beforeApprovals = state.approvalRequests.length;

    const { response } = await ask('請更改訂單狀態', 'demo-reject-selected-write');

    expect(response.status).toBe(200);
    expect(adapter.calls).toHaveLength(0);
    expect(state.toolCalls).toHaveLength(beforeToolCalls);
    expect(state.actionDrafts).toHaveLength(beforeDrafts);
    expect(state.approvalRequests).toHaveLength(beforeApprovals);
    expect(jest.mocked(llm.streamAnswer)).not.toHaveBeenCalled();
  });

  it('does not let the read-only dashboard identity confirm an existing write Draft or approve a write request', async () => {
    const executeWrite = jest.spyOn(app.get(MockConnectorAdapter, { strict: false }), 'execute');
    const beforeToolCalls = state.toolCalls.length;
    const draft = state.actionDrafts.find((item) => item.id === 'action-draft-waiting-001');
    const approval = state.approvalRequests.find((item) => item.id === 'approval-request-pending-approve-001');
    const beforeDraftStatus = draft?.status;
    const beforeApprovalStatus = approval?.status;
    const headers = createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
      claims, requestId: 'demo-direct-write-denied'
    });

    const [draftResponse, approvalResponse] = await Promise.all([
      request(app.getHttpServer()).post('/api/v1/assistant/action-drafts/action-draft-waiting-001/confirm')
        .set(headers).send({ idempotencyKey: 'demo-draft-denied' }),
      request(app.getHttpServer()).post('/api/v1/assistant/approval-requests/approval-request-pending-approve-001/approve')
        .set(headers).send({ idempotencyKey: 'demo-approval-denied' })
    ]);

    expect(draftResponse.status).toBe(403);
    expect(approvalResponse.status).toBe(403);
    expect(adapter.calls).toHaveLength(0);
    expect(executeWrite).not.toHaveBeenCalled();
    expect(state.toolCalls).toHaveLength(beforeToolCalls);
    expect(draft?.status).toBe(beforeDraftStatus);
    expect(approval?.status).toBe(beforeApprovalStatus);
  });

  it.each([
    ['unknown field', { ...periodDashboardResponse('today'), Data: { ...periodDashboardResponse('today').Data, Extra: 9 } }],
    ['missing metric', { ...periodDashboardResponse('today'), Data: { ...periodDashboardResponse('today').Data, OpenOrders: undefined } }],
    ['null Data', { ...periodDashboardResponse('today'), Data: null }],
    ['invalid Trend', { ...periodDashboardResponse('today'), Data: { ...periodDashboardResponse('today').Data,
      OpenOrders: { ...periodDashboardResponse('today').Data.OpenOrders, Trend: 'sideways' } } }],
    ['wrong response period', { ...periodDashboardResponse('today'), Data: { ...periodDashboardResponse('today').Data,
      Period: 'thisMonth' } }]
  ])('never attaches Evidence from %s', async (scenario, payload) => {
    stubSelection('today', 'today');
    adapter.responseOverride = payload;
    const requestId = `demo-invalid-${scenario.replaceAll(' ', '-')}`;
    const { response } = await ask('今天未出貨訂單有多少？', requestId);
    expect(response.status).toBe(200);
    expect(adapter.calls).toEqual(['today']);
    expect(state.evidenceRefs.filter((item) => item.requestId === requestId)).toHaveLength(0);
    expect(jest.mocked(llm.streamAnswer)).not.toHaveBeenCalled();
  });

  it('does not execute when the Customer Tool Policy is disabled', async () => {
    for (const policy of state.customerToolPolicies.filter((item) => item.toolDefinitionId.startsWith('dashboard-period-'))) {
      policy.enabled = false;
    }
    const { response } = await ask('今天未出貨訂單有多少？', 'demo-policy-disabled');
    expect(response.status).toBe(200);
    expect(jest.mocked(llm.generateAnswer)).not.toHaveBeenCalled();
    expect(adapter.calls).toHaveLength(0);
  });

  it('does not let another Customer use the dashboard session or its Evidence', async () => {
    const requestId = 'demo-cross-customer';
    const response = await request(app.getHttpServer()).post('/api/v1/assistant/sessions/session-owned-001/messages')
      .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
        claims: { ...DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE.canonicalClaims.customerB,
          permission_scopes: [permission] }, requestId
      })).send({ message: '今天未出貨訂單有多少？', pageContext: { module: 'dashboard' } });
    expect(response.status).not.toBe(200);
    expect(jest.mocked(llm.generateAnswer)).not.toHaveBeenCalled();
    expect(adapter.calls).toHaveLength(0);
    expect(state.evidenceRefs.filter((item) => item.requestId === requestId)).toHaveLength(0);
  });

  it('keeps same-named capabilities isolated across two Customers through selection and runtime', async () => {
    stubSelection('today', 'today');
    stubGroundedAnswer('OpenOrders');
    await ask('今天未出貨訂單有多少？', 'isolation-a-first');
    const aEvidence = state.evidenceRefs.find((item) => item.requestId === 'isolation-a-first');
    expect(aEvidence).toBeDefined();

    jest.mocked(llm.generateAnswer).mockImplementation(async (input) => {
      const prompt = JSON.parse(input.messages[0].content) as { question: string;
        previous?: { recentQuestions?: string[] }; tools: Array<{ toolKey: string; capabilityKey: string; description: string }> };
      if (prompt.question.includes('可用量')) {
        expect(prompt.previous?.recentQuestions).toEqual(['今天庫存現量是多少？']);
      } else expect(prompt.previous).toBeUndefined();
      expect(prompt.tools).toHaveLength(1);
      expect(prompt.tools[0]).toEqual(expect.objectContaining({
        capabilityKey: 'dashboard.period-metrics', toolKey: 'demo.customer-b.inventory.snapshot' }));
      expect(JSON.stringify(prompt)).not.toMatch(/OpenOrders|未出貨訂單|synthetic\.dashboard|isolation-a-first/);
      return { content: JSON.stringify({ decision: 'select', subjectScope: 'current', toolKey: 'demo.customer-b.inventory.snapshot',
        toolVersion: '1.0.0', parameters: {}, arguments: {} }),
      finishReason: 'stop', metadata };
    });
    jest.mocked(llm.streamAnswer).mockImplementation(async function* (input) {
      const content = input.messages.find((item) => item.role === 'tool')?.content;
      const current = input.messages.find((item) => item.role === 'user')?.content ?? '';
      const citation = input.instructions?.split('allowedCitations=')[1]?.trim();
      if (!content || !citation) throw new Error('CUSTOMER_B_EVIDENCE_MISSING');
      const focus = current.includes('可用量') ? 'AvailableStock' : 'CurrentStock';
      const value = focus === 'AvailableStock' ? 39 : 47;
      expect(content).toContain(`${focus === 'AvailableStock' ? '庫存可用量' : '庫存現量'}：${value}`);
      expect(content).not.toContain(String(periodDashboardResponse('today').Data.OpenOrders.Current));
      yield { type: 'text_delta', text: `${focus} ${value}。 [${citation}]` };
      yield { type: 'completed', finishReason: 'stop', metadata };
    });
    const bClaims = { ...DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE.canonicalClaims.customerB,
      permission_scopes: ['inventory:read'] };
    const bRequestId = 'isolation-b-own-tool';
    const b = await request(app.getHttpServer()).post('/api/v1/assistant/sessions/session-hidden-001/messages')
      .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
        claims: bClaims, requestId: bRequestId
      })).send({ message: '今天庫存現量是多少？', pageContext: { module: 'inventory' } });
    const events = parseSseResponse(b.text);
    expect(b.status).toBe(200);
    expect(inventoryAdapter.calls).toEqual([bRequestId]);
    const bEvidence = state.evidenceRefs.find((item) => item.requestId === bRequestId);
    expect(bEvidence).toBeDefined();
    expect(bEvidence?.customerId).toBe('customer-b');
    expect(bEvidence?.id).not.toBe(aEvidence?.id);
    expect(events.find((item) => item.event === 'final')?.data.data.evidenceRefs).toEqual([bEvidence?.id]);
    expect(JSON.stringify(events)).not.toContain(aEvidence?.id);
    expect(JSON.stringify(state.auditEvents.filter((item) => item.requestId === bRequestId))).not.toContain(aEvidence?.id);
    const followUpId = 'isolation-b-followup';
    const second = await request(app.getHttpServer()).post('/api/v1/assistant/sessions/session-hidden-001/messages')
      .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
        claims: bClaims, requestId: followUpId
      })).send({ message: '那可用量呢？', pageContext: { module: 'inventory' } });
    expect(second.status).toBe(200);
    expect(inventoryAdapter.calls).toEqual([bRequestId, followUpId]);
    const bSecondEvidence = state.evidenceRefs.find((item) => item.requestId === followUpId);
    expect(bSecondEvidence?.id).not.toBe(bEvidence?.id);
    expect(parseSseResponse(second.text).find((item) => item.event === 'final')?.data.data.evidenceRefs)
      .toEqual([bSecondEvidence?.id]);
    expect(JSON.stringify(parseSseResponse(second.text))).not.toContain(aEvidence?.id);
    const history = await request(app.getHttpServer()).get('/api/v1/assistant/sessions/session-hidden-001/messages')
      .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
        claims: bClaims, requestId: 'isolation-b-history'
      }));
    expect(history.status).toBe(200);
    expect(JSON.stringify(history.body)).not.toContain(aEvidence?.id);
    expect(JSON.stringify(history.body)).not.toContain('未出貨訂單');
  });

  it('does not inherit a query across actor, organization, session, integration, or revoked permission', async () => {
    stubSelection('today', 'today');
    stubGroundedAnswer('OpenOrders');
    await ask('今天未出貨訂單有多少？', 'isolation-scope-anchor');
    const anchorEvidenceId = state.evidenceRefs.find((item) => item.requestId === 'isolation-scope-anchor')?.id;
    expect(anchorEvidenceId).toBeDefined();
    const selector = jest.mocked(llm.generateAnswer);
    selector.mockClear();
    for (const [suffix, change] of [
      ['actor', { sub: 'actor-other' }], ['organization', { org_id: 'org-other' }]
    ] as const) {
      const response = await request(app.getHttpServer()).post('/api/v1/assistant/sessions/session-owned-001/messages')
        .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
          claims: { ...claims, ...change }, requestId: `isolation-${suffix}`
        })).send({ message: '跟昨天相比呢？' });
      expect(response.status).not.toBe(200);
    }
    expect(selector).not.toHaveBeenCalled();
    state.sessions.push({ ...state.sessions[0], id: 'session-isolated-new', lastMessageAt: new Date() });
    selector.mockResolvedValue({ content: JSON.stringify({ decision: 'none' }), finishReason: 'stop', metadata });
    const newSession = await request(app.getHttpServer()).post('/api/v1/assistant/sessions/session-isolated-new/messages')
      .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
        claims, requestId: 'isolation-new-session'
      })).send({ message: '跟昨天相比呢？' });
    expect(newSession.status).toBe(200);
    expect(JSON.stringify(parseSseResponse(newSession.text))).not.toContain(anchorEvidenceId);
    if (selector.mock.calls.length > 0) {
      const prompt = JSON.parse(selector.mock.calls.at(-1)?.[0].messages[0].content ?? '{}') as Record<string, unknown>;
      expect(prompt.previous).toBeUndefined();
    }
    selector.mockClear();
    await ask('跟昨天相比呢？', 'isolation-revoked', []);
    expect(selector).not.toHaveBeenCalled();
    expect(state.toolCalls.filter((item) => item.requestId === 'isolation-revoked')).toHaveLength(0);
    const otherIntegration = await request(app.getHttpServer()).post('/api/v1/assistant/sessions/session-owned-001/messages')
      .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
        claims: { ...claims, integration_id: 'integration-other' }, requestId: 'isolation-integration'
      })).send({ message: '跟昨天相比呢？' });
    expect(otherIntegration.status).toBe(404);
    expect(selector).not.toHaveBeenCalled();
    expect(state.toolCalls.filter((item) => item.requestId === 'isolation-integration')).toHaveLength(0);
    expect(JSON.stringify(otherIntegration.body)).not.toContain(anchorEvidenceId);
    expect(state.messages.filter((item) => item.requestId === 'isolation-integration')).toHaveLength(0);
    for (const policy of state.customerToolPolicies.filter((item) => item.toolDefinitionId.startsWith('dashboard-period-'))) {
      policy.enabled = false;
    }
    await ask('跟昨天相比呢？', 'isolation-policy-revoked');
    expect(selector).not.toHaveBeenCalled();
    expect(state.toolCalls.filter((item) => item.requestId === 'isolation-policy-revoked')).toHaveLength(0);
    expect(state.evidenceRefs.filter((item) => item.requestId === 'isolation-policy-revoked')).toHaveLength(0);
  });

  it('does not expose same-session History to a different Integration', async () => {
    stubSelection('today', 'today');
    stubGroundedAnswer('OpenOrders');
    await ask('今天未出貨訂單有多少？', 'history-integration-anchor');
    const ownHistory = await request(app.getHttpServer()).get('/api/v1/assistant/sessions/session-owned-001/messages')
      .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
        claims, requestId: 'history-integration-owner'
      }));
    expect(ownHistory.status).toBe(200);
    const otherHeaders = createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
      claims: { ...claims, integration_id: 'integration-other' }, requestId: 'history-integration-other'
    });
    const otherSession = await request(app.getHttpServer()).get('/api/v1/assistant/sessions/session-owned-001')
      .set(otherHeaders);
    expect(otherSession.status).toBe(404);
    const otherHistory = await request(app.getHttpServer()).get('/api/v1/assistant/sessions/session-owned-001/messages')
      .set(otherHeaders);
    expect(otherHistory.status).toBe(404);
    expect(JSON.stringify(otherHistory.body)).not.toContain('今天未出貨訂單有多少？');
    const otherMessage = await request(app.getHttpServer()).post('/api/v1/assistant/sessions/session-owned-001/messages')
      .set(otherHeaders).send({ message: '跟昨天相比呢？' });
    expect(otherMessage.status).toBe(404);
    expect(state.messages.filter((item) => item.requestId === 'history-integration-other')).toHaveLength(0);
    const sessionService = app.get(AssistantSessionService, { strict: false });
    const otherScope = createCustomerScopeFromHostIntegrationContext({ customerId: 'customer-a', integrationId: 'integration-other',
      organizationId: 'org-shared', hostApp: 'erp', actorId: 'actor-shared',
      roles: claims.roles, permissionScopes: claims.permission_scopes, requestId: 'history-integration-other' });
    expect((await sessionService.listVisibleSessions(otherScope)).some((item) =>
      item.id === 'session-owned-001')).toBe(false);
    await expect(sessionService.closeVisibleSession({ customerScope: otherScope,
      sessionId: 'session-owned-001' })).rejects.toMatchObject({ status: 404 });
    expect(state.sessions.find((item) => item.id === 'session-owned-001')?.integrationId).toBe('integration-erp');
    const context = await app.get(ConversationContextLoaderService, { strict: false }).load({ scope: {
      customerId: 'customer-a', integrationId: 'integration-other', sessionId: 'session-owned-001',
      organizationId: 'org-shared', hostApp: 'erp', actorId: 'actor-shared'
    } });
    expect(context.exchanges).toHaveLength(0);
  });

  it('does not let any Integration claim a legacy session without persisted ownership', async () => {
    const legacy = state.sessions.find((item) => item.id === 'session-owned-001');
    expect(legacy).toBeDefined();
    legacy!.integrationId = null;
    const headers = createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
      claims, requestId: 'legacy-session-denied'
    });
    const before = state.messages.length;
    expect((await request(app.getHttpServer()).get('/api/v1/assistant/sessions/session-owned-001').set(headers)).status).toBe(404);
    expect((await request(app.getHttpServer()).get('/api/v1/assistant/sessions/session-owned-001/messages').set(headers)).status).toBe(404);
    expect((await request(app.getHttpServer()).post('/api/v1/assistant/sessions/session-owned-001/messages')
      .set(headers).send({ message: '繼續' })).status).toBe(404);
    expect(state.messages).toHaveLength(before);
    expect(legacy!.integrationId).toBeNull();
    const sessionService = app.get(AssistantSessionService, { strict: false });
    const ownerScope = createCustomerScopeFromHostIntegrationContext({ customerId: 'customer-a', integrationId: 'integration-erp',
      organizationId: 'org-shared', hostApp: 'erp', actorId: 'actor-shared',
      roles: claims.roles, permissionScopes: claims.permission_scopes, requestId: 'legacy-session-denied' });
    expect((await sessionService.listVisibleSessions(ownerScope)).some((item) =>
      item.id === 'session-owned-001')).toBe(false);
    expect((await request(app.getHttpServer()).post('/api/v1/assistant/sessions')
      .set(headers).send({ pageContext: { module: 'dashboard' } })).status).toBe(201);
    expect(state.sessions.at(-1)?.integrationId).toBe('integration-erp');
  });

  it('persists the signed Integration and rejects an Integration supplied in the request body', async () => {
    const headers = createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, {
      claims, requestId: 'session-integration-owner'
    });
    const created = await request(app.getHttpServer()).post('/api/v1/assistant/sessions')
      .set(headers).send({ pageContext: { module: 'dashboard' } });
    expect(created.status).toBe(201);
    expect(state.sessions.at(-1)?.integrationId).toBe('integration-erp');
    const before = state.sessions.length;
    const spoofed = await request(app.getHttpServer()).post('/api/v1/assistant/sessions')
      .set(headers).send({ integrationId: 'integration-other', pageContext: { module: 'dashboard' } });
    expect(spoofed.status).toBe(400);
    expect(state.sessions).toHaveLength(before);
  });

  it('keeps an ambiguous follow-up closed when prior model delivery or grounding cannot be verified', async () => {
    stubSelection('today', 'today');
    stubGroundedAnswer('OpenOrders');
    await ask('今天未出貨訂單有多少？', 'unverified-prior-first');
    const selector = jest.mocked(llm.generateAnswer);
    expect(selector).toHaveBeenCalledTimes(1);
    const selectionAuditIndex = state.auditEvents.findIndex((item) => item.requestId === 'unverified-prior-first' &&
      item.eventType === 'llm_tool_selection_completed');
    expect(selectionAuditIndex).toBeGreaterThanOrEqual(0);
    state.auditEvents.splice(selectionAuditIndex, 1);
    await ask('跟昨天相比呢？', 'unverified-prior-second');
    expect(selector).toHaveBeenCalledTimes(1);
    expect(state.toolCalls.filter((item) => item.requestId === 'unverified-prior-second')).toHaveLength(0);
    const grounding = state.groundingChecks.find((item) => item.requestId === 'unverified-prior-first');
    expect(grounding).toBeDefined();
    if (grounding) grounding.covered = false;
    await ask('那退貨的呢？', 'unverified-prior-third');
    expect(selector).toHaveBeenCalledTimes(1);
    expect(state.evidenceRefs.filter((item) => item.requestId === 'unverified-prior-third')).toHaveLength(0);
  });

  it('carries verified query context through four HTTP turns while fetching fresh Evidence', async () => {
    type SelectionPrompt = { question: string; previous?: { capabilityKey: string;
      parameters: { timeRange: string }; recentQuestions?: string[] }; tools: Array<{ toolKey: string }> };
    const focusOf = (questions: string[]) => {
      const text = questions.join(' ');
      return text.lastIndexOf('退貨') > text.lastIndexOf('未出貨') ? 'ReturnedOrders' : 'OpenOrders';
    };
    jest.mocked(llm.generateAnswer).mockImplementation(async (input) => {
      const prompt = JSON.parse(input.messages[0].content) as SelectionPrompt;
      const questions = [...(prompt.previous?.recentQuestions ?? []), prompt.question];
      if (!questions.some((item) => item.includes('未出貨') || item.includes('退貨'))) throw new Error('QUERY_FOCUS_NOT_PROVIDED');
      const month = prompt.question.includes('這個月');
      const canonical = month ? 'this_month' : prompt.previous?.parameters.timeRange ?? 'today';
      const suffix = month ? 'monthly' : 'today';
      expect(prompt.tools.some((tool) => tool.toolKey === `synthetic.dashboard.period.${suffix}`)).toBe(true);
      return { content: JSON.stringify({ decision: 'select', subjectScope: 'current', toolKey: `synthetic.dashboard.period.${suffix}`,
        toolVersion: '1.0.0', parameters: { timeRange: canonical }, arguments: {} }), finishReason: 'stop', metadata };
    });
    jest.mocked(llm.streamAnswer).mockImplementation(async function* (input) {
      const questions = input.messages.filter((message) => message.role === 'assistant')
        .map((message) => message.content.split('\n')[1]).filter(Boolean);
      const current = input.messages.find((message) => message.role === 'user')?.content.split('\n')[1] ?? '';
      const focus = focusOf([...questions, current]);
      const data = periodDashboardDataFromPrompt(input.messages.find((message) => message.role === 'tool')?.content);
      const citation = input.instructions?.split('allowedCitations=')[1]?.trim();
      if (!data || !citation) throw new Error('CURRENT_EVIDENCE_NOT_PROVIDED');
      const value = data[focus];
      const answer = current.includes('相比')
        ? `${focus} 本期 ${value.Current}，前期 ${value.Previous}。`
        : `${focus} 本期 ${value.Current}。`;
      yield { type: 'text_delta', text: `${answer} [${citation}]` };
      yield { type: 'completed', finishReason: 'stop', metadata };
    });
    const turns = [
      ['今天未出貨訂單有多少？', 'today', 'OpenOrders'],
      ['那跟前一期相比呢？', 'today', 'OpenOrders'],
      ['那退貨的呢？', 'today', 'ReturnedOrders'],
      ['這個月呢？', 'thisMonth', 'ReturnedOrders']
    ] as const;
    for (const [index, [question, period, focus]] of turns.entries()) {
      const requestId = `demo-followup-${index + 1}`;
      const { response, events } = await ask(question, requestId);
      expect(response.status).toBe(200);
      const prompt = JSON.parse(jest.mocked(llm.generateAnswer).mock.calls[index]?.[0].messages[0].content ?? '{}') as SelectionPrompt;
      if (index > 0) {
        expect(prompt.previous?.capabilityKey).toBe('dashboard.period-metrics');
        expect(prompt.previous?.recentQuestions).toEqual(turns.slice(0, index).map((item) => item[0]));
      }
      expect(state.auditEvents.find((item) => item.requestId === requestId && item.eventType === 'llm_tool_selection_completed')?.metadata)
        .toEqual(expect.objectContaining({ modelCalled: true, reason: 'SELECTED' }));
      expect(adapter.calls[index]).toBe(period);
      const evidence = state.evidenceRefs.find((item) => item.requestId === requestId);
      expect(evidence).toBeDefined();
      const answer = events.find((event) => event.event === 'final')?.data.data.answer as string;
      expect(answer).toContain(String(periodDashboardResponse(period).Data[focus].Current));
      if (index === 1) expect(answer).toContain(String(periodDashboardResponse(period).Data[focus].Previous));
      expect(events.filter((event) => event.event === 'answer_delta').map((event) => event.data.data.delta).join('')).toBe(answer);
      expect(events.find((event) => event.event === 'final')?.data.data.evidenceRefs).toEqual([evidence?.id]);
      expect(state.messages.find((item) => item.requestId === requestId && item.role === 'assistant')?.content).toBe(answer);
    }
    expect(jest.mocked(llm.generateAnswer)).toHaveBeenCalledTimes(4);
    expect(adapter.calls).toEqual(['today', 'today', 'today', 'thisMonth']);
    const history = await request(app.getHttpServer()).get('/api/v1/assistant/sessions/session-owned-001/messages')
      .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, { claims, requestId: 'demo-followup-history' }));
    expect(history.status).toBe(200);
    expect(history.body.data.messages).toEqual(expect.arrayContaining([
      expect.objectContaining({ content: expect.stringContaining(String(periodDashboardResponse('thisMonth').Data.ReturnedOrders.Current)) })
    ]));
  });

  describe('a question naming no period, with whenUnspecified ask (Feature 019 D4)', () => {
    beforeAll(() => {
      const pack = JSON.parse(readFileSync(DASHBOARD_PACK, 'utf8'));
      pack.capabilities[0].parameters[0].whenUnspecified = 'ask';
      dashboardPack = join(mkdtempSync(join(tmpdir(), 'dashboard-ask-pack-')), 'pack.json');
      writeFileSync(dashboardPack, JSON.stringify(pack));
    });
    afterAll(() => { dashboardPack = DASHBOARD_PACK; });

    async function choose(choiceId: string, requestId: string, sessionId = 'session-owned-001') {
      const response = await request(app.getHttpServer()).post(`/api/v1/assistant/sessions/${sessionId}/messages`)
        .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, { claims, requestId }))
        .send({ choiceId, pageContext: { module: 'dashboard' } });
      return { response, events: response.status === 200 ? parseSseResponse(response.text) : [] };
    }

    it('asks for the period with the declared periods as choices, then queries the chosen one without the model', async () => {
      stubSelection(periodDashboardPeriods[0].suffix, periodDashboardPeriods[0].canonical);
      const asked = await ask('未出貨訂單有多少？', 'req-period-ask');
      expect(asked.response.status).toBe(200);
      expect(asked.events.map((event) => event.event)).toEqual(['answer_delta', 'final']);
      const final = asked.events.at(-1)?.data.data as { answerDecision: string; answer: string; suggestions: { id: string; label: string }[] };
      expect(final.answerDecision).toBe('clarification_required');
      expect(final.answer).toBe('要查詢哪一段期間（期間）？可選擇：今天、本週、本月。');
      expect(final.suggestions.map((item) => item.label)).toEqual(['今天', '本週', '本月']);
      expect(final.suggestions.every((item) => /^period\.[a-z0-9-]+\.\d$/.test(item.id))).toBe(true);
      expect(adapter.calls).toEqual([]);
      expect(JSON.stringify(final)).not.toContain('timeRange');

      const selections = jest.mocked(llm.generateAnswer).mock.calls.length;
      stubGroundedAnswer('OpenOrders');
      const week = periodDashboardPeriods[1];
      const chosen = await choose(final.suggestions[1].id, 'req-period-chosen');
      expect(chosen.response.status).toBe(200);
      expect(chosen.events.at(-1)?.data.data).toEqual(expect.objectContaining({ answerDecision: 'answered' }));
      expect(adapter.calls).toEqual([week.wire]);
      expect(jest.mocked(llm.generateAnswer).mock.calls).toHaveLength(selections);
      expect(state.messages.find((message) => message.requestId === 'req-period-chosen' && message.role === 'user')?.content).toBe('本週');
      expect(state.auditEvents.find((event) => event.requestId === 'req-period-chosen' && event.eventType === 'period_choice_selected')?.metadata)
        .toEqual(expect.objectContaining({ choiceId: final.suggestions[1].id, experienceConfigVersion: null }));
      expect(state.auditEvents.find((event) => event.requestId === 'req-period-chosen' &&
        event.eventType === 'capability_resolution_completed')?.metadata).toEqual(expect.objectContaining({ reasonCode: 'DECLARED_CHOICE' }));
    });

    it('rejects a period choice that this session never offered', async () => {
      stubSelection(periodDashboardPeriods[0].suffix, periodDashboardPeriods[0].canonical);
      const asked = await ask('未出貨訂單有多少？', 'req-period-ask-other');
      const id = (asked.events.at(-1)?.data.data as { suggestions: { id: string }[] }).suggestions[0].id;
      const other = await request(app.getHttpServer()).post('/api/v1/assistant/sessions')
        .set(createAuthorizedInternalIdentityHeaders(DEFAULT_INTERNAL_IDENTITY_JWT_FIXTURE, { claims, requestId: 'req-period-new-session' }))
        .send({ pageContext: { module: 'dashboard' } });
      expect(other.status).toBe(201);
      expect((await choose(id, 'req-period-other-session', other.body.data.sessionId as string)).response.status).toBe(409);
      expect((await choose(id.replace(/\.0$/, '.9'), 'req-period-unknown-index')).response.status).toBe(409);
      expect((await choose('period.message-unknown.0', 'req-period-unknown-message')).response.status).toBe(409);
      expect(adapter.calls).toEqual([]);
    });
  });
});
