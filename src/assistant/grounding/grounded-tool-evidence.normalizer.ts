import { MAX_FIELD_LABEL_LENGTH, MAX_VALUE_LABEL_LENGTH, MAX_VALUE_LABELS, TOOL_FIELD_FORMATS, type ToolFieldMetadata } from '../../tools/tool-field-display';
import { Injectable } from '@nestjs/common';
import type { GroundedCitation, GroundedToolEvidence } from './grounded-context-bundle.types';
import type { QueryPeriodV1 } from '../../capabilities/capability-pack.types';

const ALLOWED_KEYS = new Set([
  'needId', 'evidenceRefId', 'toolCallId', 'canonicalToolKey', 'status', 'executionStatus',
  'projectionStatus', 'evidenceAttached', 'projectedFacts', 'declaredFieldPaths', 'fieldMetadata', 'periods', 'observedAt'
]);

export class GroundedToolEvidenceNormalizationError extends Error {
  constructor(readonly reasonCode: string) {
    super(`Tool evidence rejected: ${reasonCode}`);
    this.name = 'GroundedToolEvidenceNormalizationError';
  }
}

export interface GroundedToolEvidenceNormalizationInput {
  readonly needId: string;
  readonly evidenceRefId: string;
  readonly toolCallId: string;
  readonly canonicalToolKey: string;
  readonly status: string;
  readonly executionStatus: string;
  readonly projectionStatus: string;
  readonly evidenceAttached: boolean;
  readonly projectedFacts: Readonly<Record<string, unknown>>;
  readonly declaredFieldPaths: readonly string[];
  readonly fieldMetadata?: Readonly<Record<string, ToolFieldMetadata>>;
  readonly periods?: readonly QueryPeriodV1[];
  readonly observedAt: string;
}

@Injectable()
export class GroundedToolEvidenceNormalizer {
  normalize(input: GroundedToolEvidenceNormalizationInput | Record<string, unknown>): GroundedToolEvidence {
    if (!isPlainObject(input) || Object.keys(input).some((key) => !ALLOWED_KEYS.has(key))) {
      throw rejected('PROHIBITED_TOOL_EVIDENCE_FIELD');
    }
    if (input.status !== 'success' || input.executionStatus !== 'executed') {
      throw rejected('TOOLCALL_NOT_SUCCESSFULLY_EXECUTED');
    }
    if (input.projectionStatus !== 'succeeded' || input.evidenceAttached !== true) {
      throw rejected('TOOL_EVIDENCE_NOT_PROJECTED_OR_ATTACHED');
    }
    const needId = text(input.needId, 128);
    const evidenceRefId = text(input.evidenceRefId, 256);
    const toolCallId = text(input.toolCallId, 256);
    const canonicalToolKey = text(input.canonicalToolKey, 256);
    const observedAt = text(input.observedAt, 64);
    if (!needId || !evidenceRefId || !toolCallId || !canonicalToolKey || !observedAt || !Number.isFinite(Date.parse(observedAt))) {
      throw rejected('TOOL_EVIDENCE_PROVENANCE_INVALID');
    }
    if (!isPlainObject(input.projectedFacts) || !Array.isArray(input.declaredFieldPaths) ||
      !input.declaredFieldPaths.every((field) => typeof field === 'string' && field.length > 0 && field.length <= 256)) {
      throw rejected('TOOL_PROJECTION_INVALID');
    }
    const declared = [...new Set(input.declaredFieldPaths)];
    const fields = leafPaths(input.projectedFacts).sort();
    if (declared.length === 0 || fields.length !== declared.length || fields.some((field) => !declared.includes(field))) {
      throw rejected('UNDECLARED_PROJECTED_FIELD');
    }
    const projectedFacts = cloneSafeFacts(input.projectedFacts);
    const fieldMetadata = validateFieldMetadata(input.fieldMetadata, declared);
    const periods = validatePeriods(input.periods);
    return deepFreeze({
      kind: 'TOOL', needId, evidenceRefId, toolCallId, canonicalToolKey,
      projectedFacts, fieldPaths: Object.freeze(declared),
      ...(fieldMetadata ? { fieldMetadata } : {}), ...(periods ? { periods } : {}), observedAt
    });
  }

  createCitation(evidence: GroundedToolEvidence): GroundedCitation {
    return deepFreeze({
      citationId: `citation-${evidence.needId}-1`, evidenceRefId: evidence.evidenceRefId,
      needId: evidence.needId, sourceKind: 'TOOL', safeLabel: evidence.canonicalToolKey
    });
  }
}

const METADATA_KEYS: readonly string[] = ['description', 'unit', 'period', 'labels', 'format', 'valueLabels', 'itemLabels', 'itemFields', 'itemOrder', 'listFields', 'rank'];

function safeMetadataText(value: unknown, maximum: number): boolean {
  return typeof value === 'string' && value.length > 0 && value.length <= maximum && ![...value].some((character) => character.charCodeAt(0) < 32);
}

const PERIOD_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Feature 019 D2: periods as the planner kept them; any other shape is rejected, never repaired. */
function validatePeriods(value: unknown): readonly QueryPeriodV1[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0 || value.length > 4 || value.some((period) => !isPlainObject(period) ||
    Object.keys(period).some((key) => !['term', 'label', 'start', 'end', 'toDate'].includes(key)) ||
    !safeMetadataText(period.term, MAX_FIELD_LABEL_LENGTH) || !safeMetadataText(period.label, MAX_FIELD_LABEL_LENGTH) ||
    typeof period.start !== 'string' || !PERIOD_DATE.test(period.start) || typeof period.end !== 'string' ||
    !PERIOD_DATE.test(period.end) || period.start > period.end || (period.toDate !== undefined && period.toDate !== true))) {
    throw rejected('TOOL_METADATA_INVALID');
  }
  return deepFreeze(value.map((period) => ({ ...period }))) as readonly QueryPeriodV1[];
}

function validateFieldMetadata(value: unknown, paths: readonly string[]): GroundedToolEvidence['fieldMetadata'] {
  if (value === undefined) return undefined;
  if (!isPlainObject(value) || Object.keys(value).some((path) => !paths.includes(path))) throw rejected('TOOL_METADATA_INVALID');
  const result: Record<string, ToolFieldMetadata> = {};
  for (const [path, item] of Object.entries(value)) {
    if (!isPlainObject(item) || Object.keys(item).some((key) => !METADATA_KEYS.includes(key))) {
      throw rejected('TOOL_METADATA_INVALID');
    }
    const safe: { description?: string; unit?: string; period?: string } = {};
    for (const key of ['description', 'unit', 'period'] as const) {
      const entry = item[key];
      if (entry === undefined) continue;
      if (!safeMetadataText(entry, 160)) throw rejected('TOOL_METADATA_INVALID');
      safe[key] = entry as string;
    }
    // Feature 018 D5 display metadata, as the projector derived it from the Tool output schema.
    const labels = item.labels;
    if (labels !== undefined && (!Array.isArray(labels) || labels.length !== path.split('.').length ||
      labels.some((label) => label !== '' && !safeMetadataText(label, MAX_FIELD_LABEL_LENGTH)))) throw rejected('TOOL_METADATA_INVALID');
    const format = item.format;
    if (format !== undefined && !(TOOL_FIELD_FORMATS as readonly unknown[]).includes(format)) throw rejected('TOOL_METADATA_INVALID');
    const valueLabels = item.valueLabels;
    if (valueLabels !== undefined && (!isPlainObject(valueLabels) || Object.keys(valueLabels).length > MAX_VALUE_LABELS ||
      Object.values(valueLabels).some((text) => !safeMetadataText(text, MAX_VALUE_LABEL_LENGTH)))) throw rejected('TOOL_METADATA_INVALID');
    const itemLabels = item.itemLabels;
    if (itemLabels !== undefined && (!isPlainObject(itemLabels) || Object.keys(itemLabels).length > 64 ||
      Object.values(itemLabels).some((text) => !safeMetadataText(text, MAX_FIELD_LABEL_LENGTH)))) throw rejected('TOOL_METADATA_INVALID');
    const itemFields = item.itemFields;
    if (itemFields !== undefined && (!isPlainObject(itemFields) || Object.keys(itemFields).length > 64 ||
      Object.values(itemFields).some((field) => !isPlainObject(field) ||
        Object.keys(field).some((key) => key !== 'format' && key !== 'valueLabels' && key !== 'unit') ||
        (field.unit !== undefined && !safeMetadataText(field.unit, MAX_FIELD_LABEL_LENGTH)) ||
        (field.format !== undefined && !(TOOL_FIELD_FORMATS as readonly unknown[]).includes(field.format)) ||
        (field.valueLabels !== undefined && (!isPlainObject(field.valueLabels) || Object.keys(field.valueLabels).length > MAX_VALUE_LABELS ||
          Object.values(field.valueLabels).some((text) => !safeMetadataText(text, MAX_VALUE_LABEL_LENGTH))))))) {
      throw rejected('TOOL_METADATA_INVALID');
    }
    const itemOrder = item.itemOrder;
    if (itemOrder !== undefined && (!Array.isArray(itemOrder) || itemOrder.length > 64 ||
      itemOrder.some((name) => typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(name)))) throw rejected('TOOL_METADATA_INVALID');
    const rank = item.rank;
    if (rank !== undefined && (!Array.isArray(rank) || rank.length === 0 || rank.length > 16 ||
      rank.some((position) => !Number.isInteger(position) || position < 0 || position > 64))) throw rejected('TOOL_METADATA_INVALID');
    const listFields = item.listFields;
    if (listFields !== undefined && (!Array.isArray(listFields) || listFields.length === 0 || listFields.length > 64 ||
      listFields.some((name) => typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(name)))) throw rejected('TOOL_METADATA_INVALID');
    result[path] = { ...safe, ...(labels ? { labels: [...labels] as string[] } : {}),
      ...(itemOrder ? { itemOrder: [...itemOrder] as string[] } : {}),
      ...(listFields ? { listFields: [...listFields] as string[] } : {}),
      ...(rank ? { rank: [...rank] as number[] } : {}),
      ...(itemLabels ? { itemLabels: { ...itemLabels } as Record<string, string> } : {}),
      ...(itemFields ? { itemFields: deepFreeze(JSON.parse(JSON.stringify(itemFields))) as ToolFieldMetadata['itemFields'] } : {}),
      ...(format ? { format: format as ToolFieldMetadata['format'] } : {}),
      ...(valueLabels ? { valueLabels: { ...valueLabels } as Record<string, string> } : {}) };
  }
  return deepFreeze(result);
}

function leafPaths(value: Record<string, unknown>, parent = ''): string[] {
  return Object.entries(value).flatMap(([key, nested]) => {
    const path = parent ? `${parent}.${key}` : key;
    return isPlainObject(nested) && Object.keys(nested).length > 0
      ? leafPaths(nested, path) : [path];
  });
}

function cloneSafeFacts(value: Record<string, unknown>): Readonly<Record<string, unknown>> {
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort()) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(key) || /token|credential|secret|permission|raw|connector|adapter/i.test(key)) {
      throw rejected('PROHIBITED_PROJECTED_FIELD');
    }
    result[key] = cloneProjectedValue(value[key], 0);
  }
  return deepFreeze(result);
}

function cloneProjectedValue(value: unknown, depth: number): unknown {
  if (depth > 4) throw rejected('INVALID_PROJECTED_VALUE');
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return value;
  if (Array.isArray(value) && value.length <= 100) return Object.freeze(value.map((item) => cloneProjectedValue(item, depth + 1)));
  if (isPlainObject(value) && Object.keys(value).length <= 32) {
    const output: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,127}$/.test(key) || /token|credential|secret|permission|raw|connector|adapter/i.test(key)) throw rejected('PROHIBITED_PROJECTED_FIELD');
      output[key] = cloneProjectedValue(value[key], depth + 1);
    }
    return Object.freeze(output);
  }
  throw rejected('INVALID_PROJECTED_VALUE');
}

function text(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max ? value : undefined;
}
function rejected(reason: string) { return new GroundedToolEvidenceNormalizationError(reason); }
function isPlainObject(value: unknown): value is Record<string, any> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const nested of Object.values(value as Record<string, unknown>)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}
