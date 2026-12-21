import { parseCustomerCapabilityPackV1 } from '../../src/capabilities/capability-pack.parser';
import { resolveCapabilityBinding, validateCapabilityCatalogBindings } from '../../src/capabilities/capability-binding.rules';
import { dateRangeBounds, queryPeriod } from '../../src/capabilities/capability-parameter-values';
import type { CapabilityBindingV1, CapabilityDefinitionV1, ScopedCapabilityCatalogV1 } from '../../src/capabilities/capability-pack.types';
import type { RegisteredToolDefinition } from '../../src/tools/tool-registry.types';
import { RiskLevel, ToolOperation } from '../../src/generated/prisma/enums';
import { ToolRegistryService } from '../../src/tools/tool-registry.service';

// Feature 018 D9 (date range parameters) and D10 (at least one condition).

/** A Taipei wall-clock time as a UTC instant (Taipei is UTC+8 without daylight saving). */
const taipei = (local: string) => new Date(`${local}+08:00`);

describe('dateRangeBounds', () => {
  it.each([
    // Wednesday 2026-12-09
    ['2026-12-09T10:00:00', 'today', '2026-12-09', '2026-12-09'],
    ['2026-12-09T10:00:00', 'this_week', '2026-12-07', '2026-12-13'],
    ['2026-12-09T10:00:00', 'next_week', '2026-12-14', '2026-12-20'],
    ['2026-12-09T10:00:00', 'last_week', '2026-11-30', '2026-12-06'],
    ['2026-12-09T10:00:00', 'last_month', '2026-11-01', '2026-11-30'],
    // A Sunday still belongs to the week that started on Monday.
    ['2026-12-13T23:30:00', 'this_week', '2026-12-07', '2026-12-13'],
    ['2026-12-14T00:10:00', 'this_week', '2026-12-14', '2026-12-20'],
    // Weeks and months across a year end; February in a leap year.
    ['2026-12-31T12:00:00', 'tomorrow', '2027-01-01', '2027-01-01'],
    ['2026-12-31T12:00:00', 'next_week', '2027-01-04', '2027-01-10'],
    ['2026-12-31T12:00:00', 'next_month', '2027-01-01', '2027-01-31'],
    ['2027-01-01T08:00:00', 'last_month', '2026-12-01', '2026-12-31'],
    ['2027-01-01T08:00:00', 'yesterday', '2026-12-31', '2026-12-31'],
    ['2027-01-01T08:00:00', 'this_week', '2026-12-28', '2027-01-03'],
    ['2028-02-10T08:00:00', 'this_month', '2028-02-01', '2028-02-29']
  ])('at %s Taipei, %s is %s to %s', (now, period, start, end) => {
    expect(dateRangeBounds(period, taipei(now))).toEqual({ start, end });
  });

  it('uses the Taipei date even when it is still the previous day in UTC', () => {
    expect(dateRangeBounds('today', new Date('2026-12-09T17:00:00Z'))).toEqual({ start: '2026-12-10', end: '2026-12-10' });
  });

  it('knows no other period', () => {
    expect(dateRangeBounds('recent_days', taipei('2026-12-09T10:00:00'))).toBeUndefined();
    expect(dateRangeBounds('last_three_months', taipei('2026-12-09T10:00:00'))).toBeUndefined();
  });
});

function packInput(capabilityChange: Record<string, unknown> = {}, mappings: unknown[] = dateMappings()): Record<string, unknown> {
  return {
    version: '1', packId: 'pack-a', packVersion: '1.0.0', customerId: 'customer-a', integrationId: 'integration-a',
    hostApps: ['host-a'], active: true,
    capabilities: [{
      version: '1', capabilityKey: 'records.list', active: true, kind: 'READ_ONLY_TOOL', safeLabel: 'Records',
      semanticProfiles: [{ version: '1', locale: 'zh-TW', aliases: ['records'], examples: ['which records'], resourceTerms: ['record'],
        intentTerms: ['list'], metricTerms: ['due'], requiredSignalGroups: ['resource'] }],
      parameters: [dueDate(), recordNo()],
      requireOneOf: ['dueDate', 'recordNo'],
      ...capabilityChange
    }],
    bindings: [{ version: '1', bindingId: 'records', bindingVersion: '1.0.0', active: true, capabilityKey: 'records.list',
      semanticConstraints: [], target: { kind: 'TOOL', toolKey: 'tool.records', toolVersion: '1.0.0' }, mappings }]
  };
}
function dueDate(change: Record<string, unknown> = {}) {
  return { version: '1', parameterName: 'dueDate', type: 'enum', required: false, semanticTerms: ['due date'], dateRange: true,
    values: [{ value: 'this_week', aliases: ['this week'] }, { value: 'next_week', aliases: ['next week'] }], ...change };
}
function recordNo() {
  return { version: '1', parameterName: 'recordNo', type: 'bounded_string', required: false, semanticTerms: ['record number'],
    maxLength: 32, tokenSyntax: 'SAFE_IDENTIFIER', prefixes: [] };
}
function dateMappings() {
  return [
    { version: '1', targetArgument: 'dueFrom', source: 'DATE_RANGE', parameterName: 'dueDate', bound: 'start' },
    { version: '1', targetArgument: 'dueTo', source: 'DATE_RANGE', parameterName: 'dueDate', bound: 'end' },
    { version: '1', targetArgument: 'recordNo', source: 'CANONICAL_PARAMETER', parameterName: 'recordNo' }
  ];
}

describe('Capability Pack date range and requireOneOf fields', () => {
  it('parses a date range parameter, its mappings and the conditions', () => {
    const parsed = parseCustomerCapabilityPackV1(packInput());
    expect(parsed.capabilities[0].requireOneOf).toEqual(['dueDate', 'recordNo']);
    expect(parsed.capabilities[0].parameters[0]).toMatchObject({ dateRange: true });
    expect(parsed.bindings[0].mappings[0]).toEqual({ version: '1', targetArgument: 'dueFrom', source: 'DATE_RANGE', parameterName: 'dueDate', bound: 'start' });
  });

  it.each([
    ['a period that is not a calendar period', packInput({ parameters: [dueDate({ values: [{ value: 'recent_days', aliases: ['recent'] }] }), recordNo()] })],
    ['a comparison on a date range', packInput({ parameters: [dueDate({ values: [{ value: 'this_week', aliases: ['w'], comparesWith: 'last_week' }] }), recordNo()] })],
    ['dateRange other than true', packInput({ parameters: [dueDate({ dateRange: false }), recordNo()] })],
    ['a single condition', packInput({ requireOneOf: ['dueDate'] })],
    ['an undeclared condition', packInput({ requireOneOf: ['dueDate', 'missing'] })],
    ['a required condition', packInput({ parameters: [dueDate({ required: true }), recordNo()] })],
    ['a bound other than start or end', packInput({}, [{ version: '1', targetArgument: 'dueFrom', source: 'DATE_RANGE', parameterName: 'dueDate', bound: 'middle' }])],
    ['an unknown date format', packInput({}, [{ version: '1', targetArgument: 'dueFrom', source: 'DATE_RANGE', parameterName: 'dueDate', bound: 'start', format: 'epoch' }])],
    ['period dates on a date range', packInput({ parameters: [dueDate({ periodDates: 'full' }), recordNo()] })],
    ['period dates of an unknown kind', packInput({ parameters: [dueDate({ dateRange: undefined, periodDates: 'week' }), recordNo()] })]
  ])('rejects %s', (_name, input) => {
    expect(() => parseCustomerCapabilityPackV1(input)).toThrow('CAPABILITY_PACK_INVALID');
  });
});

const tool: RegisteredToolDefinition = {
  id: 'tool-v1', key: 'tool.records', name: 'tool.records', version: '1.0.0', description: '',
  operation: ToolOperation.read, riskLevel: RiskLevel.low, active: true, connectorKey: 'mock', timeoutMs: 1000,
  requiredPermissionScopes: [],
  inputSchema: { type: 'object', additionalProperties: false, required: [], properties: {
    dueFrom: { type: 'string', minLength: 10, maxLength: 10 }, dueTo: { type: 'string', minLength: 10, maxLength: 10 },
    recordNo: { type: 'string', maxLength: 32 } } },
  outputSchema: { required: [] }, hasSideEffect: false, requiresConfirmation: false, requiresApproval: false
};

function scoped(input = packInput()): ScopedCapabilityCatalogV1 {
  const pack = parseCustomerCapabilityPackV1(input);
  return { version: '1', packId: pack.packId, packVersion: pack.packVersion, customerId: pack.customerId, integrationId: pack.integrationId,
    hostApp: 'host-a', capabilities: pack.capabilities as CapabilityDefinitionV1[], bindings: pack.bindings as CapabilityBindingV1[] };
}
function tools(selected: RegisteredToolDefinition = tool) {
  const validator = new ToolRegistryService({} as never, {} as never);
  return {
    resolveExactExecutableTool: async (key: string, version: string) =>
      key === selected.key && version === selected.version ? { tool: selected } : { deniedReason: 'tool_not_registered' as const },
    validateNamedOperation: (resolved: RegisteredToolDefinition, candidate: unknown) => validator.validateNamedOperation(resolved, candidate as never)
  };
}

describe('query periods (Feature 019 D2)', () => {
  const now = taipei('2026-12-09T10:00:00');
  it('ends a current period at today when the data runs to date, and keeps whole past periods', () => {
    expect(queryPeriod('期間', 'this_month', true, now)).toEqual({ term: '期間', label: '本月', start: '2026-12-01', end: '2026-12-09', toDate: true });
    expect(queryPeriod('期間', 'this_month', false, now)).toEqual({ term: '期間', label: '本月', start: '2026-12-01', end: '2026-12-31' });
    expect(queryPeriod('期間', 'last_week', true, now)).toEqual({ term: '期間', label: '上週', start: '2026-11-30', end: '2026-12-06' });
    expect(queryPeriod('期間', 'today', true, now)).toEqual({ term: '期間', label: '今天', start: '2026-12-09', end: '2026-12-09' });
    expect(queryPeriod('期間', 'recent_days', true, now)).toBeUndefined();
  });

  it('accepts period dates on a calendar period parameter that is not a date range', () => {
    const { dateRange: _dateRange, ...period } = dueDate();
    const parsed = parseCustomerCapabilityPackV1(packInput({ parameters: [{ ...period, periodDates: 'to_date' }, recordNo()] }));
    expect(parsed.capabilities[0].parameters[0]).toMatchObject({ periodDates: 'to_date' });
    expect(parsed.capabilities[0].parameters[0]).not.toHaveProperty('dateRange');
  });
});

describe('date range bindings', () => {
  const now = taipei('2026-12-09T10:00:00');

  // Feature 019 D2: the query's period with its dates goes with the Tool candidate, for the answer to state.
  it('states the dates of a date range period it queried', async () => {
    await expect(resolveCapabilityBinding(scoped(), 'records.list', { dueDate: 'this_week' }, tools() as never, now)).resolves.toMatchObject({
      toolCandidate: { periods: [{ term: expect.any(String), label: '本週', start: '2026-12-07', end: '2026-12-13' }] } });
    const byNumber = await resolveCapabilityBinding(scoped(), 'records.list', { recordNo: 'R-1' }, tools() as never, now);
    expect(byNumber.outcome === 'RESOLVED' && byNumber.toolCandidate.periods).toBeFalsy();
  });

  it('fills the start and end arguments with the dates of the chosen period', async () => {
    const result = await resolveCapabilityBinding(scoped(), 'records.list', { dueDate: 'next_week' }, tools() as never, now);
    expect(result).toMatchObject({ outcome: 'RESOLVED', parameters: { dueDate: 'next_week' },
      toolCandidate: { arguments: { dueFrom: '2026-12-14', dueTo: '2026-12-20' } } });
  });

  it('sends the first and last second of the period in Asia/Taipei for a datetime mapping', async () => {
    const mappings = dateMappings().map((mapping) => mapping.source === 'DATE_RANGE' ? { ...mapping, format: 'datetime' } : mapping);
    const wide = { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...(tool.inputSchema.properties as object),
      dueFrom: { type: 'string', maxLength: 25 }, dueTo: { type: 'string', maxLength: 25 } } } };
    await expect(resolveCapabilityBinding(scoped(packInput({}, mappings)), 'records.list', { dueDate: 'this_week' },
      tools(wide as RegisteredToolDefinition) as never, now)).resolves.toMatchObject({ outcome: 'RESOLVED',
      toolCandidate: { arguments: { dueFrom: '2026-12-07T00:00:00+08:00', dueTo: '2026-12-13T23:59:59+08:00' } } });
    // A date-only argument cannot hold a timestamp.
    await expect(validateCapabilityCatalogBindings(scoped(packInput({}, mappings)), tools() as never)).rejects.toThrow('CAPABILITY_BINDING_INVALID');
  });

  it('asks for one of the conditions when none has a value', async () => {
    await expect(resolveCapabilityBinding(scoped(), 'records.list', {}, tools() as never, now)).resolves.toEqual({
      version: '1', outcome: 'NEEDS_CLARIFICATION', reasonCode: 'MISSING_REQUIRED_FILTER',
      capability: { packId: 'pack-a', packVersion: '1.0.0', capabilityKey: 'records.list', safeLabel: 'Records' },
      missingParameters: ['dueDate', 'recordNo'], invalidParameters: [], conflictingParameters: [] });
    await expect(resolveCapabilityBinding(scoped(), 'records.list', { recordNo: 'R-1' }, tools() as never, now))
      .resolves.toMatchObject({ outcome: 'RESOLVED', toolCandidate: { arguments: { recordNo: 'R-1' } } });
  });

  it.each([
    ['the period passed through as a canonical value', [{ version: '1', targetArgument: 'dueFrom', source: 'CANONICAL_PARAMETER', parameterName: 'dueDate' }]],
    ['the same bound twice', [
      { version: '1', targetArgument: 'dueFrom', source: 'DATE_RANGE', parameterName: 'dueDate', bound: 'start' },
      { version: '1', targetArgument: 'dueTo', source: 'DATE_RANGE', parameterName: 'dueDate', bound: 'start' }]],
    ['a date range from a parameter that is not one', [{ version: '1', targetArgument: 'recordNo', source: 'DATE_RANGE', parameterName: 'recordNo', bound: 'start' }]]
  ])('rejects %s', async (_name, mappings) => {
    const input = packInput({}, mappings);
    delete (input.capabilities as Record<string, unknown>[])[0].requireOneOf;
    await expect(validateCapabilityCatalogBindings(scoped(input), tools() as never)).rejects.toThrow('CAPABILITY_BINDING_INVALID');
  });

  it('rejects a Tool argument that cannot hold a date', async () => {
    const narrow = { ...tool, inputSchema: { ...tool.inputSchema, properties: { ...(tool.inputSchema.properties as object), dueFrom: { type: 'integer' } } } };
    await expect(validateCapabilityCatalogBindings(scoped(), tools(narrow as RegisteredToolDefinition) as never)).rejects.toThrow('CAPABILITY_BINDING_INVALID');
    await expect(validateCapabilityCatalogBindings(scoped(), tools() as never)).resolves.toBeUndefined();
  });
});
