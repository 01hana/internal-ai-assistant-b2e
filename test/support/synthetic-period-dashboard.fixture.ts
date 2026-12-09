import { RiskLevel, ToolOperation } from '../../src/generated/prisma/enums';
import type { RegisteredToolDefinition } from '../../src/tools/tool-registry.types';

/**
 * Fictional order-statistics dashboard with one fixed-period Connector operation per period (Customer A,
 * pack test/fixtures/capability-packs/customer-a-dashboard-periods.v1.json). Each metric carries current and
 * previous values, so projections exercise nested Result Policy paths. Not a real Customer contract.
 */
export const periodDashboardPeriods = [
  { canonical: 'today', wire: 'today', suffix: 'today' },
  { canonical: 'this_week', wire: 'thisWeek', suffix: 'weekly' },
  { canonical: 'this_month', wire: 'thisMonth', suffix: 'monthly' }
] as const;

export type PeriodDashboardWirePeriod = (typeof periodDashboardPeriods)[number]['wire'];

/** Metric names and the descriptions the Tool schema exposes. */
export const periodDashboardMetrics = {
  OpenOrders: '未出貨訂單統計', ShippedOrders: '已出貨訂單統計', ReturnedOrders: '退貨訂單統計', OnTimeRate: '準時出貨率'
} as const;

export type PeriodDashboardMetric = keyof typeof periodDashboardMetrics;

const DISPLAYED_FIELDS = { 本期: 'Current', 前期: 'Previous', 本期減前期: 'Change', 相對變化: 'ChangePercentage' } as const;

/**
 * Rebuilds the dashboard Data from the「名稱：值」lines the generation prompt shows (Feature 018 D5), for stub
 * providers that answer from the evidence they were given. Undefined when the tool evidence is missing.
 */
export function periodDashboardDataFromPrompt(content: string | undefined):
  Record<PeriodDashboardMetric, { Current: number; Previous: number; Change: number; ChangePercentage: number; Trend: string }> | undefined {
  if (!content?.includes('SERVER_PROJECTED_TOOL_EVIDENCE')) return undefined;
  const data = Object.fromEntries(periodDashboardMetricNames.map((name) => [name, {}])) as Record<string, Record<string, number | string>>;
  for (const line of content.split('\n')) {
    const match = /^- ([^：]+)：(.+)$/.exec(line);
    if (!match) continue;
    const [metricLabel, fieldLabel] = match[1].split('／');
    const name = periodDashboardMetricNames.find((metric) => periodDashboardMetrics[metric] === metricLabel);
    if (!name) continue;
    if (fieldLabel === undefined) data[name].Trend = match[2];
    else if (fieldLabel in DISPLAYED_FIELDS) data[name][DISPLAYED_FIELDS[fieldLabel as keyof typeof DISPLAYED_FIELDS]] = Number.parseFloat(match[2]);
  }
  return data as ReturnType<typeof periodDashboardDataFromPrompt>;
}
export const periodDashboardMetricNames = Object.keys(periodDashboardMetrics) as PeriodDashboardMetric[];
export const PERIOD_DASHBOARD_SCOPE = 'dashboard:read';
export const periodDashboardToolKey = (suffix: string) => `synthetic.dashboard.period.${suffix}`;

const closed = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const wireNumber = { type: 'number' };
const wireString = { type: 'string', maxLength: 128 };
const wireMetric = closed({ Current: wireNumber, Previous: wireNumber, Change: wireNumber, Trend: wireString, ChangePercentage: wireNumber });
const wireData = closed({ ...Object.fromEntries(periodDashboardMetricNames.map((name) => [name, wireMetric])),
  LastUpdated: wireString, Period: wireString });

const outputMetric = (name: PeriodDashboardMetric) => {
  const unit = name === 'OnTimeRate' ? '%' : '筆';
  return {
    type: 'object', additionalProperties: false, description: periodDashboardMetrics[name],
    required: ['Current', 'Previous', 'Change', 'Trend', 'ChangePercentage'],
    properties: {
      Current: { type: 'number', description: '本期', 'x-unit': unit },
      Previous: { type: 'number', description: '前期', 'x-unit': unit },
      Change: { type: 'number', description: '本期減前期', 'x-unit': name === 'OnTimeRate' ? '百分點' : '筆' },
      Trend: { type: 'string', enum: ['up', 'down', 'neutral'] },
      ChangePercentage: { type: 'number', description: '相對變化', 'x-unit': '%' }
    }
  };
};

const outputData = closed({
  ...Object.fromEntries(periodDashboardMetricNames.map((name) => [name, outputMetric(name)])),
  LastUpdated: { type: 'string', description: '最後更新時間' },
  Period: { type: 'string', enum: ['today', 'thisWeek', 'thisMonth'], description: '本次統計期間' }
});

/** Tool output schema with its Result Policy; the period is pinned to the operation's fixed period. */
export function periodDashboardOutputSchema(period: PeriodDashboardWirePeriod) {
  return {
    ...closed({ Data: { ...outputData, properties: { ...outputData.properties,
      Period: { ...(outputData.properties.Period as Record<string, unknown>), enum: [period] } } } }),
    'x-assistant-result-policy': {
      version: '1', allowedFieldPaths: ['Data', 'Data.Period'], deniedFieldPaths: [], permissionMasks: [],
      limits: { maxDepth: 4, maxItems: 100, maxStringLength: 512, maxTotalBytes: 16 * 1024 },
      evidenceSafeProvenanceFields: ['Data.Period']
    }
  };
}

/** Projected field paths per answer: five per metric, plus LastUpdated and Period. */
export const PERIOD_DASHBOARD_FIELD_PATH_COUNT = periodDashboardMetricNames.length * 5 + 2;

export function periodDashboardTool(period: (typeof periodDashboardPeriods)[number]): RegisteredToolDefinition {
  const key = periodDashboardToolKey(period.suffix);
  return {
    id: `fixture-${key}`, key, name: key, version: '1.0.0', description: '合成儀表板期間統計',
    operation: ToolOperation.read, riskLevel: RiskLevel.low, active: true, connectorKey: 'business', timeoutMs: 1000,
    requiredPermissionScopes: [PERIOD_DASHBOARD_SCOPE],
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
    outputSchema: periodDashboardOutputSchema(period.wire),
    hasSideEffect: false, requiresConfirmation: false, requiresApproval: false
  };
}

export const periodDashboardManifest = {
  version: '1', connectorKey: 'business', operations: periodDashboardPeriods.map((period) => ({
    operationKey: periodDashboardToolKey(period.suffix), contractVersion: '1.0.0',
    inputSchema: closed({}, []), upstreamServiceRef: 'synthetic-dashboard-api',
    request: { profile: 'GET_QUERY_V1', path: '/dashboard/period-stats', fixedQuery: { Period: period.wire }, argumentMappings: [] },
    credentialProfileRef: 'synthetic-dashboard-bearer-v1', readOnly: true,
    response: { validationProfile: 'FULL_CLOSED_SCHEMA_V1', acceptedHttpStatuses: [200],
      acceptedApplicationCodes: [200], applicationCodePointer: '/Code', contentType: 'application/json',
      schema: closed({ Code: { type: 'integer' }, ExecutionTime: wireString, Message: wireString, Data: wireData }),
      extraction: [], structuredOutputSchema: closed({ Data: wireData }) },
    limits: { maxRequestBytes: 1024, maxResponseBytes: 16 * 1024, maxDepth: 5, maxItems: 20, maxStringLength: 512, timeoutMs: 1000 },
    errorMap: {}, readinessDependency: 'synthetic-dashboard-api'
  }))
};

export function periodDashboardResponse(period: PeriodDashboardWirePeriod) {
  const ordinal = { today: 1, thisWeek: 2, thisMonth: 3 }[period];
  const metric = (base: number, rate = false) => {
    const Current = rate ? base + ordinal / 4 : base + ordinal * 10;
    const Previous = rate ? base - 1 : base + (ordinal - 1) * 10;
    const Change = Current - Previous;
    return { Current, Previous, Change, Trend: 'up', ChangePercentage: Previous === 0 ? 0 : Number(((Change / Previous) * 100).toFixed(2)) };
  };
  return {
    Code: 200, ExecutionTime: '2026-10-28T00:00:00Z', Message: 'OK',
    Data: { OpenOrders: metric(1), ShippedOrders: metric(2), ReturnedOrders: metric(3), OnTimeRate: metric(80, true),
      LastUpdated: '2026-10-28T00:00:00Z', Period: period }
  };
}
