// Feature 018 D5: display metadata a Tool definition may declare on its output schema, so answers use the customer's
// own words instead of field names, codes and raw timestamps. Pure functions, shared by the result projector, the
// generation prompt, the answer renderer and offline validation (assistant-cli).

/** Display formats a Tool output field may declare with `x-format`. */
export const TOOL_FIELD_FORMATS = Object.freeze(['datetime', 'date', 'ratio'] as const);
export type ToolFieldFormat = (typeof TOOL_FIELD_FORMATS)[number];

export interface ToolFieldMetadata {
  readonly description?: string;
  readonly unit?: string;
  readonly period?: string;
  /** One display label per path segment ('' where the segment declares none), from `x-label` or `description`. */
  readonly labels?: readonly string[];
  readonly format?: ToolFieldFormat;
  /** Display words for the field's enum values, from `x-value-labels`. */
  readonly valueLabels?: Readonly<Record<string, string>>;
  /** For a list of objects: the label of each item field, from its `x-label` or `description`. */
  readonly itemLabels?: Readonly<Record<string, string>>;
  /** For a list of objects: the format and value labels of each item field that declares them. */
  readonly itemFields?: Readonly<Record<string, ToolItemFieldDisplay>>;
  /**
   * For a list of objects: the order to show item fields in — the item's `required` list first, then the rest. Object
   * keys do not keep their order once a Tool definition is stored (Postgres jsonb sorts them); arrays do.
   */
  readonly itemOrder?: readonly string[];
  /**
   * For a list of objects: the item fields one line of the list shows, in this order, from `x-list-fields` (Feature 019
   * D1). Absent: every field. A list holding one record still shows every field.
   */
  readonly listFields?: readonly string[];
  /**
   * Feature 019: the field's position among its siblings at each path segment, from the parent's `required` list
   * (64 where the segment is not listed). Answers show fields in this order; stored schemas lose key order.
   */
  readonly rank?: readonly number[];
}

export interface ToolItemFieldDisplay {
  readonly format?: ToolFieldFormat;
  readonly valueLabels?: Readonly<Record<string, string>>;
  /** Feature 019: the item field's unit, from its `x-unit`. */
  readonly unit?: string;
}

export const MAX_FIELD_LABEL_LENGTH = 48;
export const MAX_VALUE_LABEL_LENGTH = 32;
export const MAX_VALUE_LABELS = 32;
export const MAX_LIST_FIELDS = 64;
const LABEL_SEPARATOR = '／';
/** The rank of a path segment its parent's `required` list does not name. */
const UNRANKED = 64;

export class ToolFieldDisplayError extends Error {
  constructor(readonly pointer: string, message: string) {
    super(message);
  }
}

/**
 * Checks the display keywords of every node of an output schema. Returns the problems found (empty when valid);
 * the projector refuses a Tool result whose schema has any, so `assistant validate` reports them first.
 */
export function toolFieldDisplayProblems(schema: unknown, pointer = ''): ToolFieldDisplayError[] {
  if (!isRecord(schema)) return [];
  const problems: ToolFieldDisplayError[] = [];
  const label = schema['x-label'];
  if (label !== undefined && !displayText(label, MAX_FIELD_LABEL_LENGTH)) {
    problems.push(new ToolFieldDisplayError(`${pointer}/x-label`, `x-label 必須是 1–${MAX_FIELD_LABEL_LENGTH} 字、不含控制字元`));
  }
  const format = schema['x-format'];
  if (format !== undefined && !(TOOL_FIELD_FORMATS as readonly unknown[]).includes(format)) {
    problems.push(new ToolFieldDisplayError(`${pointer}/x-format`, `x-format 只能是 ${TOOL_FIELD_FORMATS.join('、')}`));
  }
  const valueLabels = schema['x-value-labels'];
  if (valueLabels !== undefined) {
    const values = Array.isArray(schema.enum) ? schema.enum : undefined;
    if (!isRecord(valueLabels) || !values || Object.keys(valueLabels).length === 0 ||
      Object.keys(valueLabels).length > MAX_VALUE_LABELS ||
      Object.entries(valueLabels).some(([value, text]) => !values.includes(value) || !displayText(text, MAX_VALUE_LABEL_LENGTH))) {
      problems.push(new ToolFieldDisplayError(`${pointer}/x-value-labels`,
        `x-value-labels 只能用於有 enum 的欄位，每個鍵必須是 enum 的值，中文名稱 1–${MAX_VALUE_LABEL_LENGTH} 字`));
    }
  }
  const listFields = schema['x-list-fields'];
  if (listFields !== undefined) {
    const itemProperties = isRecord(schema.items) && isRecord(schema.items.properties) ? schema.items.properties : undefined;
    if (!itemProperties || !Array.isArray(listFields) || listFields.length === 0 || listFields.length > MAX_LIST_FIELDS ||
      new Set(listFields).size !== listFields.length ||
      listFields.some((name) => typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(itemProperties, name))) {
      problems.push(new ToolFieldDisplayError(`${pointer}/x-list-fields`,
        `x-list-fields 只能用於清單（項目為物件），必須是 1–${MAX_LIST_FIELDS} 個不重複、且存在於項目欄位中的名稱`));
    }
  }
  if (isRecord(schema.properties)) {
    for (const [name, child] of Object.entries(schema.properties)) {
      problems.push(...toolFieldDisplayProblems(child, `${pointer}/properties/${name}`));
    }
  }
  if (isRecord(schema.items)) problems.push(...toolFieldDisplayProblems(schema.items, `${pointer}/items`));
  return problems;
}

/** Display metadata of one leaf field path; undefined parts are left out. Throws on invalid display keywords. */
export function toolFieldDisplay(schema: unknown, fieldPath: string):
  Pick<ToolFieldMetadata, 'labels' | 'format' | 'valueLabels' | 'itemLabels' | 'itemFields' | 'itemOrder' | 'listFields' | 'rank'> {
  const labels: string[] = [];
  const rank: number[] = [];
  let current = schema;
  for (const segment of fieldPath.split('.')) {
    if (!isRecord(current) || !isRecord(current.properties)) throw new ToolFieldDisplayError(fieldPath, 'unknown field');
    const position = Array.isArray(current.required) ? current.required.indexOf(segment) : -1;
    rank.push(position >= 0 && position < UNRANKED ? position : UNRANKED);
    current = current.properties[segment];
    if (!isRecord(current)) throw new ToolFieldDisplayError(fieldPath, 'unknown field');
    const label = current['x-label'] ?? current.description;
    labels.push(displayText(label, MAX_FIELD_LABEL_LENGTH) ? label as string : '');
  }
  const leaf = current as Record<string, unknown>;
  const problems = toolFieldDisplayProblems(leaf);
  if (problems.length > 0) throw problems[0];
  const itemProperties = isRecord(leaf.items) && isRecord(leaf.items.properties) ? leaf.items.properties : undefined;
  const itemLabels = Object.fromEntries(Object.entries(itemProperties ?? {}).flatMap(([name, child]) => {
    const label = isRecord(child) ? child['x-label'] ?? child.description : undefined;
    return displayText(label, MAX_FIELD_LABEL_LENGTH) ? [[name, label as string]] : [];
  }));
  const itemFields = Object.fromEntries(Object.entries(itemProperties ?? {}).flatMap(([name, child]) => {
    const unit = isRecord(child) && displayText(child['x-unit'], MAX_FIELD_LABEL_LENGTH) ? child['x-unit'] as string : undefined;
    if (!isRecord(child) || (child['x-format'] === undefined && !isRecord(child['x-value-labels']) && unit === undefined)) return [];
    return [[name, Object.freeze({
      ...(child['x-format'] !== undefined ? { format: child['x-format'] as ToolFieldFormat } : {}),
      ...(unit !== undefined ? { unit } : {}),
      ...(isRecord(child['x-value-labels']) ? { valueLabels: Object.freeze({ ...child['x-value-labels'] as Record<string, string> }) } : {})
    })]];
  }));
  return {
    ...(Object.keys(itemLabels).length > 0 ? { itemLabels: Object.freeze(itemLabels) } : {}),
    ...(Object.keys(itemFields).length > 0 ? { itemFields: Object.freeze(itemFields) } : {}),
    ...(itemProperties && Object.keys(itemProperties).length > 1 ? { itemOrder: Object.freeze(itemOrder(leaf.items as Record<string, unknown>)) } : {}),
    ...(Array.isArray(leaf['x-list-fields']) ? { listFields: Object.freeze([...leaf['x-list-fields'] as string[]]) } : {}),
    ...(labels.some(Boolean) ? { labels: Object.freeze(labels) } : {}),
    // Only fields declared for display are ordered; others add no metadata.
    ...(labels.some(Boolean) && rank.some((position) => position < UNRANKED) ? { rank: Object.freeze(rank) } : {}),
    ...(leaf['x-format'] !== undefined ? { format: leaf['x-format'] as ToolFieldFormat } : {}),
    ...(isRecord(leaf['x-value-labels']) ? { valueLabels: Object.freeze({ ...leaf['x-value-labels'] as Record<string, string> }) } : {})
  };
}

function itemOrder(items: Record<string, unknown>): string[] {
  const names = Object.keys(items.properties as Record<string, unknown>);
  const required = Array.isArray(items.required) ? items.required.filter((name): name is string => names.includes(name as string)) : [];
  return [...new Set([...required, ...names])];
}

/** The label shown for a field: its labelled segments joined, or the field path when none is labelled. */
export function fieldDisplayLabel(fieldPath: string, metadata: ToolFieldMetadata | undefined): string {
  const labels = metadata?.labels?.filter(Boolean) ?? [];
  if (labels.length > 0) return labels.join(LABEL_SEPARATOR);
  return metadata?.description ?? fieldPath;
}

const ISO_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;

/** A field value as shown to the user: value labels, then the declared format; ISO timestamps always become Asia/Taipei. */
export function fieldDisplayValue(value: unknown, metadata: ToolFieldMetadata | undefined): string {
  if (typeof value === 'string' && metadata?.valueLabels && Object.prototype.hasOwnProperty.call(metadata.valueLabels, value)) {
    return metadata.valueLabels[value];
  }
  if (typeof value === 'number' && metadata?.format === 'ratio') return `${round(value * 100)}%`;
  if (typeof value === 'string') {
    const formatted = formatTimestamp(value, metadata?.format === 'date');
    if (formatted) return formatted;
  }
  if (typeof value === 'number') return String(round(value));
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (value === null || value === undefined || value === '') return '未提供';
  if (isRecord(value)) {
    // One item of a list: each field by its item label (or name), in the item's order.
    const order = metadata?.itemOrder ?? [];
    const rank = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length);
    return Object.entries(value).sort(([left], [right]) => rank(left) - rank(right)).map(([name, nested]) =>
      `${metadata?.itemLabels?.[name] ?? name} ${fieldDisplayValue(nested, metadata?.itemFields?.[name])}${itemUnit(nested, metadata?.itemFields?.[name])}`).join('，');
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** The unit after an item field's value (a space and the unit), when it declares one and has a value. */
export function itemUnit(value: unknown, field: ToolItemFieldDisplay | undefined): string {
  return field?.unit && field.format !== 'ratio' && value !== null && value !== undefined && value !== '' ? ` ${field.unit}` : '';
}

/** `YYYY/MM/DD HH:mm` (or `YYYY/MM/DD`) in Asia/Taipei for an ISO 8601 date or timestamp; undefined otherwise. */
export function formatTimestamp(value: string, dateOnly = false): string | undefined {
  const date = ISO_DATE.exec(value);
  if (date) return `${date[1]}/${date[2]}/${date[3]}`;
  const match = ISO_DATETIME.exec(value);
  if (!match) return undefined;
  // A timestamp without an offset is already local time.
  const instant = match[6] ? Date.parse(value) : Date.parse(`${value}+08:00`);
  if (!Number.isFinite(instant)) return undefined;
  const local = new Date(instant + TAIPEI_OFFSET_MS);
  const pad = (part: number) => String(part).padStart(2, '0');
  const day = `${local.getUTCFullYear()}/${pad(local.getUTCMonth() + 1)}/${pad(local.getUTCDate())}`;
  return dateOnly ? day : `${day} ${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`;
}

/**
 * Words of the Tool evidence that must not reach an answer, with their display text: field names and dotted
 * paths (by their labels) and labelled enum values. Only entries with a label are returned.
 */
export function internalTermReplacements(fields: Readonly<Record<string, ToolFieldMetadata>>): ReadonlyMap<string, string> {
  const terms = new Map<string, string>();
  for (const [path, metadata] of Object.entries(fields)) {
    const segments = path.split('.');
    const labels = metadata.labels ?? [];
    for (let start = 0; start < segments.length; start++) {
      const words = labels.slice(start).filter(Boolean);
      if (words.length === 0) continue;
      const term = segments.slice(start).join('.');
      if (!terms.has(term)) terms.set(term, words.join(LABEL_SEPARATOR));
    }
    segments.forEach((segment, index) => {
      if (labels[index] && !terms.has(segment)) terms.set(segment, labels[index]);
    });
    for (const [value, text] of Object.entries(metadata.valueLabels ?? {})) if (!terms.has(value)) terms.set(value, text);
    for (const [name, text] of Object.entries(metadata.itemLabels ?? {})) if (!terms.has(name)) terms.set(name, text);
    for (const item of Object.values(metadata.itemFields ?? {})) {
      for (const [value, text] of Object.entries(item.valueLabels ?? {})) if (!terms.has(value)) terms.set(value, text);
    }
  }
  return terms;
}

/** Replaces internal terms (whole words only, longest first) and ISO timestamps in answer text. */
export function replaceInternalTerms(text: string, terms: ReadonlyMap<string, string>): string {
  let result = text.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g,
    (match) => formatTimestamp(match) ?? match);
  for (const [term, display] of [...terms].sort((left, right) => right[0].length - left[0].length)) {
    result = result.replace(new RegExp(`(?<![A-Za-z0-9_.])${escapeRegExp(term)}(?![A-Za-z0-9_])`, 'g'), display);
  }
  return result;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function displayText(value: unknown, maximum: number): boolean {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maximum &&
    ![...value].some((character) => character.charCodeAt(0) < 32);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
