// Feature 019 D1: the data part of an answer, laid out by the server from one Tool evidence item. The model writes only
// the opening sentences; everything listed here comes from the projected, allowed fields and is the same text every time
// for the same evidence. Pure function: no model, clock or I/O.
import type { SafeConversationValue } from '../conversation/conversation.types';
import { fieldDisplayLabel, fieldDisplayValue, itemUnit, type ToolFieldMetadata } from '../../tools/tool-field-display';

export interface ToolEvidenceForRendering {
  readonly facts: Readonly<Record<string, SafeConversationValue>>;
  readonly fieldMetadata?: Readonly<Record<string, ToolFieldMetadata>>;
}

export interface ToolEvidenceRenderOptions {
  /** The period the data covers with its dates (D2), shown as the first line; omitted when the query had none. */
  readonly periodLine?: string;
  /** The period names the period line states (本週…): a field showing only one of them repeats it and is left out. */
  readonly periodLabels?: readonly string[];
}

type Field = Readonly<{ path: string; value: unknown; metadata: ToolFieldMetadata | undefined; label: string }>;

// The fields of a summarized list (connector-runtime-contract listSummaryOutputSchema): the total and whether only the
// first items are included, shown together as the heading of the `items` list; and one `countsBy<Field>` list of
// { value, count } per grouped field, shown on one line.
const TOTAL_FIELD = 'totalCount';
const TRUNCATED_FIELD = 'truncated';
const ITEMS_FIELD = 'items';
const LABEL_SEPARATOR = '／';
const GROUP_COUNTS_FIELD = /^countsBy[A-Z]/u;

/** The data lines of one Tool evidence item, joined with line breaks. */
export function renderToolEvidence(evidence: ToolEvidenceForRendering, options: ToolEvidenceRenderOptions = {}): string {
  const fields = leafFields(evidence);
  const total = fields.find((field) => field.path === TOTAL_FIELD && typeof field.value === 'number');
  const truncated = fields.find((field) => field.path === TRUNCATED_FIELD && typeof field.value === 'boolean');
  const groupCounts = total ? fields.filter(isGroupCounts) : [];
  const lists = fields.filter((field) => isRecordList(field) && !groupCounts.includes(field));
  // The total and truncation describe the summarized `items` list (or the only list of records).
  const summarized = total ? (lists.find((field) => field.path === ITEMS_FIELD) ?? (lists.length === 1 ? lists[0] : undefined)) : undefined;
  const unit = total?.metadata?.unit;

  const lines: string[] = options.periodLine ? [options.periodLine] : [];
  const scalars = byRank(fields).filter((field) => !(summarized && (field === total || field === truncated)) &&
    !isRecordList(field) && !groupCounts.includes(field) &&
    !(options.periodLine && !Array.isArray(field.value) && options.periodLabels?.includes(fieldDisplayValue(field.value, field.metadata))));
  lines.push(...scalarLines(scalars));
  for (const counts of groupCounts) lines.push(groupCountsLine(counts, unit));
  for (const list of lists) {
    lines.push(...renderList(list, list === summarized ? (total!.value as number) : undefined,
      list === summarized ? truncated?.value === true : false, list === summarized ? unit : undefined));
  }
  return lines.join('\n');
}

/**
 * Scalar fields, one per line; the fields of one labelled object (for example one metric's current value, previous
 * value and change) share a line: 「完工率：本週 80 %，上週 75 %，增減 5 百分點」.
 */
function scalarLines(fields: readonly Field[]): string[] {
  const groups = new Map<string, { label?: string; members: Field[] }>();
  for (const field of fields) {
    const labels = field.metadata?.labels ?? [];
    const parentLabel = labels.slice(0, -1).filter(Boolean).join(LABEL_SEPARATOR);
    const parent = field.path.includes('.') && parentLabel ? field.path.slice(0, field.path.lastIndexOf('.')) : undefined;
    const key = parent !== undefined ? `object:${parent}` : `field:${field.path}`;
    const group = groups.get(key) ?? { ...(parent !== undefined ? { label: parentLabel } : {}), members: [] };
    group.members.push(field);
    groups.set(key, group);
  }
  return [...groups.values()].map(({ label, members }) => label !== undefined && members.length > 1
    ? `${label}：${members.map((member) => `${childLabel(member)} ${scalarOrValues(member)}`).join('，')}`
    : members.map((member) => `${member.label}：${scalarOrValues(member)}`).join('\n'));
}

/**
 * Fields in the order the Tool's schema declares (its `required` lists); fields without a rank keep their place after
 * the ranked ones. Stored schemas and facts sort object keys, so the evidence's own order is alphabetical.
 */
function byRank(fields: readonly Field[]): Field[] {
  const compare = (left: readonly number[] = [], right: readonly number[] = []) => {
    for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
      const difference = (left[index] ?? 64) - (right[index] ?? 64);
      if (difference !== 0) return difference;
    }
    return 0;
  };
  return fields.map((field, index) => ({ field, index }))
    .sort((left, right) => compare(left.field.metadata?.rank, right.field.metadata?.rank) || left.index - right.index)
    .map(({ field }) => field);
}

function childLabel(field: Field): string {
  const labels = field.metadata?.labels ?? [];
  return labels.at(-1) || field.path.slice(field.path.lastIndexOf('.') + 1);
}

/** A summary's counts per value of one field, on one line: 「各狀態：處理中 3 筆、完成 2 筆」. */
function groupCountsLine(field: Field, unit: string | undefined): string {
  const entries = field.value as readonly Readonly<{ value: unknown; count: number }>[];
  if (entries.length === 0) return `${field.label}：（無）`;
  const valueMetadata = field.metadata?.itemFields?.value;
  return `${field.label}：${entries.map((entry) => `${fieldDisplayValue(entry.value, valueMetadata)} ${entry.count}${unit ? ` ${unit}` : ' 筆'}`).join('、')}`;
}

/** A summary's `countsBy<Field>` list: every entry is exactly { value, count }. */
function isGroupCounts(field: Field): boolean {
  return GROUP_COUNTS_FIELD.test(field.path) && Array.isArray(field.value) && field.value.every((entry) =>
    entry !== null && typeof entry === 'object' && !Array.isArray(entry) && typeof (entry as { count?: unknown }).count === 'number' &&
    Object.keys(entry).every((key) => key === 'value' || key === 'count'));
}

function renderList(list: Field, total: number | undefined, truncated: boolean, unit: string | undefined): string[] {
  const items = list.value as readonly Record<string, unknown>[];
  if (items.length === 0) return [`${list.label}：${total !== undefined ? `共 0${unit ? ` ${unit}` : ''}` : '（無）'}`];
  // One record (for example a record looked up by its number): every field on its own line, no list heading.
  if (items.length === 1 && (total === undefined || total === 1)) return itemFieldLines(items[0], list.metadata);
  const count = total ?? items.length;
  const heading = `${list.label}：共 ${count}${unit ? ` ${unit}` : ' 筆'}` +
    (truncated || count > items.length ? `（只列出前 ${items.length}${unit ? ` ${unit}` : ' 筆'}）` : '');
  // `x-list-fields` keeps a list short: each line shows only those fields, in that order.
  const listFields = list.metadata?.listFields;
  const lineMetadata = listFields ? { ...list.metadata, itemOrder: listFields } : list.metadata;
  const shown = (item: Record<string, unknown>) => listFields
    ? Object.fromEntries(listFields.filter((name) => Object.prototype.hasOwnProperty.call(item, name)).map((name) => [name, item[name]]))
    : item;
  // The line's first field names the record (a status, a number): its value leads the line, the other fields follow.
  const lead = (listFields ?? list.metadata?.itemOrder ?? [])[0];
  const line = (item: Record<string, unknown>, index: number) => {
    const fields = shown(item);
    const leadValue = lead !== undefined && typeof fields[lead] === 'string' && fields[lead] !== ''
      ? fieldDisplayValue(fields[lead], lineMetadata?.itemFields?.[lead]) : undefined;
    if (leadValue === undefined) return `${index + 1}. ${fieldDisplayValue(fields, lineMetadata)}`;
    const rest = Object.fromEntries(Object.entries(fields).filter(([name]) => name !== lead));
    return Object.keys(rest).length > 0 ? `${index + 1}. ${leadValue}：${fieldDisplayValue(rest, lineMetadata)}` : `${index + 1}. ${leadValue}`;
  };
  return [heading, ...items.map(line)];
}

function itemFieldLines(item: Record<string, unknown>, metadata: ToolFieldMetadata | undefined): string[] {
  const order = metadata?.itemOrder ?? [];
  const rank = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length);
  return Object.keys(item).sort((left, right) => rank(left) - rank(right) || left.localeCompare(right)).map((name) =>
    `${metadata?.itemLabels?.[name] ?? name}：${fieldDisplayValue(item[name], metadata?.itemFields?.[name])}${itemUnit(item[name], metadata?.itemFields?.[name])}`);
}

function scalarOrValues(field: Field): string {
  const unit = field.metadata?.unit && field.metadata.format !== 'ratio' ? ` ${field.metadata.unit}` : '';
  const period = field.metadata?.period ? `（${field.metadata.period}）` : '';
  const shown = Array.isArray(field.value)
    ? (field.value.length === 0 ? '（無）' : field.value.map((entry) => fieldDisplayValue(entry, field.metadata)).join('、'))
    : fieldDisplayValue(field.value, field.metadata);
  return `${shown}${unit}${period}`;
}

/** Every leaf field (an array counts as a leaf) with its display label, in the evidence's own order. */
function leafFields(evidence: ToolEvidenceForRendering): Field[] {
  const fields: Array<{ path: string; value: unknown; metadata: ToolFieldMetadata | undefined }> = [];
  const visit = (value: unknown, path: string): void => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, nested] of Object.entries(value)) visit(nested, path ? `${path}.${key}` : key);
      return;
    }
    fields.push({ path, value, metadata: evidence.fieldMetadata?.[path] });
  };
  visit(evidence.facts, '');
  const labelled = fields.map((field) => ({ ...field, label: fieldDisplayLabel(field.path, field.metadata) }));
  // Two fields that would read the same keep their path, so they stay distinguishable (as in the generation prompt).
  const repeated = new Set(labelled.map((field) => field.label).filter((label, index, labels) => labels.indexOf(label) !== index));
  return labelled.map((field) => repeated.has(field.label) && field.label !== field.path
    ? { ...field, label: `${field.label}（${field.path}）` } : field);
}

/** A list of records: its entries are objects, or (when empty) its schema declares item fields. */
function isRecordList(field: Field): boolean {
  if (!Array.isArray(field.value)) return false;
  if (field.value.length === 0) return Boolean(field.metadata?.itemLabels || field.metadata?.itemOrder);
  return field.value.every((entry) => entry !== null && typeof entry === 'object' && !Array.isArray(entry));
}
