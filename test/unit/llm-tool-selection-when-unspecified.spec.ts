import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LlmToolSelectionService, namedEnumValues } from '../../src/query-understanding/llm-tool-selection.service';
import { createFeature011DirectHarness } from '../support/feature011-direct.fixture';

// Feature 019 D4: LLM Tool selection with a period parameter that declares `whenUnspecified`. Synthetic customer only.
const basePack = 'test/fixtures/capability-packs/customer-a-work-orders.v1.json';
const host = { customerId: 'customer-a', integrationId: 'integration-a',
  hostApp: 'admin', organizationId: 'org', actorId: 'actor', roles: [],
  permissionScopes: ['menu:ERP_DASHBOARD:read'], requestId: 'request' };
const input = (text: string, previous?: { capabilityKey: string; parameters: Record<string, string> }) => ({ text,
  requestId: 'request', sessionId: 'session', messageId: 'message', host, identity: {} as never, ...(previous ? { previous } : {}) });
const choice = (toolKey: string, timeRange: string) => JSON.stringify({ decision: 'select', subjectScope: 'current', names: [],
  subjectText: '', toolKey, toolVersion: '1.0.0', parameters: { timeRange }, arguments: {} });

function packWith(whenUnspecified: unknown): string {
  const pack = JSON.parse(readFileSync(basePack, 'utf8'));
  pack.capabilities[0].parameters[0].whenUnspecified = whenUnspecified;
  const path = join(mkdtempSync(join(tmpdir(), 'when-unspecified-pack-')), 'pack.json');
  writeFileSync(path, JSON.stringify(pack));
  return path;
}

async function setup(answer: string, packPath: string) {
  const harness = await createFeature011DirectHarness([packPath]);
  const resolve = harness.tools.resolveExactToolForCustomer.getMockImplementation()!;
  harness.tools.resolveExactToolForCustomer.mockImplementation(async (key: string, version: string, customerId: string) => {
    const found = await resolve(key, version, customerId);
    return found.resolved ? { resolved: { ...found.resolved,
      tool: { ...found.resolved.tool, requiredPermissionScopes: ['menu:ERP_DASHBOARD:read'] } } } : found;
  });
  const generateAnswer = jest.fn(async (_prompt: { messages: { content: string }[]; instructions?: string }) => ({ content: answer, finishReason: 'stop',
    metadata: { provider: 'stub', model: 'stub', fallbackUsed: false } }));
  const append = jest.fn(async (_event: { metadata: Record<string, unknown> }) => undefined);
  const service = new LlmToolSelectionService(harness.registry, { ...harness.tools, isExecutableReadOnly: () => true } as never,
    harness.binding, { generateAnswer } as never, { append } as never);
  return { service, append, generateAnswer };
}

describe('LLM Tool selection with whenUnspecified (Feature 019 D4)', () => {
  it('queries the declared default period, and its Tool, when the question names no period', async () => {
    const { service, append, generateAnswer } = await setup(choice('work-orders.today-new-count', 'today'), packWith({ default: 'this_month' }));
    expect(await service.select(input('新增了多少張工單？'))).toMatchObject({ outcome: 'RESOLVED', parameters: { timeRange: 'this_month' },
      toolCandidate: { key: 'work-orders.monthly-new-count', version: '1.0.0' } });
    // The model is told the server fills in the period, so it never declines for want of one.
    const offered = JSON.parse(generateAnswer.mock.calls[0][0].messages[0].content) as
      { tools: { canonicalParameters: { name: string; required: boolean; whenUnspecified?: string }[] }[] };
    expect(offered.tools[0].canonicalParameters[0]).toMatchObject({ name: 'timeRange', required: false, whenUnspecified: 'filled_by_server' });
    expect(generateAnswer.mock.calls[0][0].instructions).toContain('marked whenUnspecified');
    expect(append.mock.calls[0][0].metadata).toMatchObject({ reason: 'SELECTED', periodDefaulted: true,
      toolKey: 'work-orders.monthly-new-count' });
  });

  it('keeps the period the question names, and the one carried over from the previous question', async () => {
    const named = await setup(choice('work-orders.today-new-count', 'today'), packWith({ default: 'this_month' }));
    expect(await named.service.select(input('今天新增了多少張工單？'))).toMatchObject({ outcome: 'RESOLVED',
      parameters: { timeRange: 'today' } });
    const carried = await setup(choice('work-orders.weekly-new-count', 'this_week'), packWith({ default: 'this_month' }));
    expect(await carried.service.select(input('那新增了多少張？', { capabilityKey: 'work-orders.count', parameters: { timeRange: 'this_week' } })))
      .toMatchObject({ outcome: 'RESOLVED', parameters: { timeRange: 'this_week' }, toolCandidate: { key: 'work-orders.weekly-new-count' } });
  });

  it('asks for the period with the declared periods as choices', async () => {
    const { service, append } = await setup(choice('work-orders.today-new-count', 'today'), packWith('ask'));
    expect(await service.select(input('新增了多少張工單？'))).toEqual({ version: '1', outcome: 'NEEDS_CLARIFICATION',
      capability: expect.objectContaining({ capabilityKey: 'work-orders.count' }), reasonCode: 'PERIOD_UNSPECIFIED',
      missingParameters: ['timeRange'], invalidParameters: [], conflictingParameters: [], parameters: {},
      choices: [{ value: 'this_month', label: '本月' }, { value: 'today', label: '今天' }, { value: 'this_week', label: '本週' }] });
    expect(append.mock.calls[0][0].metadata).toMatchObject({ reason: 'PERIOD_UNSPECIFIED' });
  });
});

describe('enum values named in the question (Feature 019)', () => {
  const status = { version: '1' as const, parameterName: 'status', type: 'enum' as const, required: false, semanticTerms: ['紀錄階段'],
    values: [{ value: 'shipped', aliases: ['已出貨', '出貨了'] }, { value: 'received', aliases: ['已收貨'] }] };
  const period = { version: '1' as const, parameterName: 'timeRange', type: 'enum' as const, required: true, semanticTerms: ['期間'],
    values: [{ value: 'this_week', aliases: ['本週'] }] };

  it('applies the one value the question names by a declared term, never a period', () => {
    expect(namedEnumValues([status, period], '本週出貨了哪些單？')).toEqual({ status: 'shipped' });
    expect(namedEnumValues([status], '有哪些紀錄？')).toEqual({});
    // Terms of two values: left to the model.
    expect(namedEnumValues([status], '已出貨和已收貨的有哪些？')).toEqual({});
  });
});
