import { parseCustomerCapabilityPackV1 } from '../../src/capabilities/capability-pack.parser';
import {
  CapabilityParameterResolverService,
  freezeCapabilityResolutionResultV1
} from '../../src/capabilities/capability-parameter-resolver.service';
import { unspecifiedPeriod } from '../../src/capabilities/capability-when-unspecified';
import type { CapabilityDefinitionV1 } from '../../src/capabilities/capability-pack.types';

// Feature 019 D4: a period parameter's `whenUnspecified` (default period or ask). Synthetic customer only.
function packInput(change: Record<string, unknown> = {}): Record<string, unknown> {
  // A change to undefined removes the field.
  const capabilityChange = (base: Record<string, unknown>) => Object.fromEntries(Object.entries({ ...base, ...change })
    .filter(([, value]) => value !== undefined));
  return {
    version: '1', packId: 'pack-a', packVersion: '1.0.0', customerId: 'customer-a', integrationId: 'integration-a',
    hostApps: ['host-a'], active: true,
    capabilities: [capabilityChange({
      version: '1', capabilityKey: 'records.list', active: true, kind: 'READ_ONLY_TOOL', safeLabel: 'Records',
      semanticProfiles: [{ version: '1', locale: 'zh-TW', aliases: ['紀錄清單'], examples: ['有哪些紀錄'], resourceTerms: ['紀錄'],
        intentTerms: ['列出'], metricTerms: ['到期'], requiredSignalGroups: ['resource'] }],
      parameters: [dueDate({ whenUnspecified: { default: 'this_week' } }), recordNo()],
      requireOneOf: ['dueDate', 'recordNo']
    })],
    bindings: [{ version: '1', bindingId: 'records', bindingVersion: '1.0.0', active: true, capabilityKey: 'records.list',
      semanticConstraints: [], target: { kind: 'TOOL', toolKey: 'tool.records', toolVersion: '1.0.0' },
      mappings: [{ version: '1', targetArgument: 'recordNo', source: 'CANONICAL_PARAMETER', parameterName: 'recordNo' }] }]
  };
}
function dueDate(change: Record<string, unknown> = {}) {
  return { version: '1', parameterName: 'dueDate', type: 'enum', required: false, semanticTerms: ['到期日'], dateRange: true,
    values: [{ value: 'this_week', aliases: ['這週'] }, { value: 'next_week', aliases: ['下週'] }], ...change };
}
function timeRange(change: Record<string, unknown> = {}) {
  return { version: '1', parameterName: 'timeRange', type: 'enum', required: true, semanticTerms: ['期間'],
    values: [{ value: 'today', aliases: ['今天'] }, { value: 'this_month', aliases: ['本月'] }], ...change };
}
function recordNo() {
  return { version: '1', parameterName: 'recordNo', type: 'bounded_string', required: false, semanticTerms: ['單號'],
    maxLength: 32, tokenSyntax: 'SAFE_IDENTIFIER', prefixes: ['R-'] };
}
const capabilityOf = (input: Record<string, unknown>) => parseCustomerCapabilityPackV1(input).capabilities[0] as CapabilityDefinitionV1;
const reference = { packId: 'pack-a', packVersion: '1.0.0', capabilityKey: 'records.list', safeLabel: 'Records' };

describe('whenUnspecified in a Capability Pack', () => {
  it('parses a default period and asking', () => {
    expect(capabilityOf(packInput()).parameters[0]).toMatchObject({ whenUnspecified: { default: 'this_week' } });
    expect(capabilityOf(packInput({ parameters: [dueDate({ whenUnspecified: 'ask' }), recordNo()] })).parameters[0])
      .toMatchObject({ whenUnspecified: 'ask' });
    expect(capabilityOf(packInput({ parameters: [timeRange({ whenUnspecified: 'ask' })], requireOneOf: undefined })).parameters[0])
      .toMatchObject({ whenUnspecified: 'ask' });
  });

  it.each([
    ['a default that is not one of its periods', packInput({ parameters: [dueDate({ whenUnspecified: { default: 'last_month' } }), recordNo()] })],
    ['asking with a single period', packInput({ parameters: [dueDate({ whenUnspecified: 'ask', values: [{ value: 'this_week', aliases: ['這週'] }] }), recordNo()] })],
    ['an unknown form', packInput({ parameters: [dueDate({ whenUnspecified: 'guess' }), recordNo()] })],
    ['extra keys', packInput({ parameters: [dueDate({ whenUnspecified: { default: 'this_week', ask: true } }), recordNo()] })],
    ['a parameter that is not a period', packInput({ parameters: [dueDate(), recordNo(), { version: '1', parameterName: 'status',
      type: 'enum', required: false, semanticTerms: ['狀態'], values: [{ value: 'open', aliases: ['處理中'] }, { value: 'done', aliases: ['完成'] }],
      whenUnspecified: 'ask' }] })],
    ['two parameters declaring it', packInput({ parameters: [dueDate({ whenUnspecified: 'ask' }), recordNo(),
      dueDate({ parameterName: 'shipDate', semanticTerms: ['出貨日'], whenUnspecified: 'ask' })] })]
  ])('rejects %s', (_name, input) => {
    expect(() => parseCustomerCapabilityPackV1(input)).toThrow('CAPABILITY_PACK_INVALID');
  });
});

describe('unspecifiedPeriod', () => {
  it('fills in the default only when no period and no other required condition is given', () => {
    const capability = capabilityOf(packInput());
    expect(unspecifiedPeriod(capability, {})).toEqual({ kind: 'DEFAULT', parameterName: 'dueDate', value: 'this_week' });
    expect(unspecifiedPeriod(capability, { dueDate: 'next_week' })).toEqual({ kind: 'NONE' });
    // A record number is the condition; the question is not about a period.
    expect(unspecifiedPeriod(capability, { recordNo: 'R-1001' })).toEqual({ kind: 'NONE' });
  });

  it('offers every declared period with its name when asking', () => {
    const capability = capabilityOf(packInput({ parameters: [dueDate({ whenUnspecified: 'ask' }), recordNo()] }));
    expect(unspecifiedPeriod(capability, {})).toEqual({ kind: 'ASK', parameterName: 'dueDate',
      choices: [{ value: 'this_week', label: '本週' }, { value: 'next_week', label: '下週' }] });
  });
});

describe('rule-based parameter resolution with whenUnspecified', () => {
  const resolver = new CapabilityParameterResolverService();

  it('uses the default for a required period the question does not name, without counting it as a text signal', () => {
    const capability = capabilityOf(packInput({ parameters: [timeRange({ whenUnspecified: { default: 'this_month' } })], requireOneOf: undefined }));
    const result = resolver.resolve({ capability, capabilityRef: reference, text: '完工率是多少？' });
    expect(result).toEqual({ status: 'VALID', parameters: { timeRange: 'this_month' }, validatedParameterNames: [] });
    expect(resolver.resolve({ capability, capabilityRef: reference, text: '今天完工率是多少？' }))
      .toMatchObject({ status: 'VALID', parameters: { timeRange: 'today' } });
  });

  it('asks for the period, keeping the other values, when the parameter declares ask', () => {
    const capability = capabilityOf(packInput({ parameters: [timeRange({ whenUnspecified: 'ask' }), recordNo()], requireOneOf: undefined }));
    const result = resolver.resolve({ capability, capabilityRef: reference, text: 'R-1001 的完工率？' });
    expect(result.status).toBe('ISSUES');
    expect(result.status === 'ISSUES' && result.result).toEqual({ version: '1', outcome: 'NEEDS_CLARIFICATION', capability: reference,
      reasonCode: 'PERIOD_UNSPECIFIED', missingParameters: ['timeRange'], invalidParameters: [], conflictingParameters: [],
      parameters: { recordNo: 'R-1001' }, choices: [{ value: 'today', label: '今天' }, { value: 'this_month', label: '本月' }] });
    expect(() => freezeCapabilityResolutionResultV1(result.status === 'ISSUES' ? result.result : (undefined as never))).not.toThrow();
  });

  it('still reports a required parameter without whenUnspecified as missing', () => {
    const capability = capabilityOf(packInput({ parameters: [timeRange()], requireOneOf: undefined }));
    expect(resolver.resolve({ capability, capabilityRef: reference, text: '完工率是多少？' }))
      .toMatchObject({ status: 'ISSUES', result: { reasonCode: 'PARAMETER_ISSUES', missingParameters: ['timeRange'] } });
  });
});
