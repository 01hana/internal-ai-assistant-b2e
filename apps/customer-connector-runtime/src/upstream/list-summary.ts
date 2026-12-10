import { CONNECTOR_LIMITS_V1, groupCountsField, type ConnectorOperationManifestEntryV1 } from '@ideaxpress/connector-runtime-contract';

type Response = ConnectorOperationManifestEntryV1['response'];
type Scalar = string | number | boolean | null;

/** Rows at the summary's items pointer, or undefined when the operation has no summary or the value is not an array. */
export function summarizedRows(raw: unknown, response: Response): readonly unknown[] | undefined {
  if (!response.listSummary) return undefined;
  const rows = valueAt(raw, response.listSummary.itemsPointer);
  return Array.isArray(rows) ? rows : undefined;
}

/**
 * True when the upstream says more rows match than it returned (a paged answer): summarizing it would present a
 * partial list as complete. Undefined total (not declared or not an integer) is left to schema validation.
 */
export function upstreamHasMoreRows(raw: unknown, response: Response, rowCount: number): boolean {
  const pointer = response.listSummary?.totalPointer;
  if (!pointer) return false;
  const total = valueAt(raw, pointer);
  return typeof total === 'number' && Number.isInteger(total) && total > rowCount;
}

/** Counts, groups, sorts and trims the upstream rows; undefined when a group has too many distinct values. */
export function summarizeList(raw: unknown, response: Response): Readonly<Record<string, unknown>> | undefined {
  const summary = response.listSummary;
  const rows = summarizedRows(raw, response);
  if (!summary || !rows || !rows.every(isRecord)) return undefined;
  // The upstream total must agree with the rows: fewer rows never reach here, more rows than it counted are inconsistent.
  if (summary.totalPointer !== undefined && valueAt(raw, summary.totalPointer) !== rows.length) return undefined;
  const sorted = summary.sortBy ? [...rows].sort(compareBy(summary.sortBy.field, summary.sortBy.order)) : rows;
  const output: Record<string, unknown> = {
    totalCount: rows.length,
    truncated: rows.length > summary.maxItems,
    items: sorted.slice(0, summary.maxItems).map((row) =>
      Object.fromEntries(summary.fields.filter((name) => Object.prototype.hasOwnProperty.call(row, name)).map((name) => [name, row[name]])))
  };
  for (const name of summary.groupCounts ?? []) {
    const counted = groupCounts(rows, name);
    if (!counted) return undefined;
    output[groupCountsField(name)] = counted;
  }
  return output;
}

function groupCounts(rows: readonly Record<string, unknown>[], name: string): readonly Readonly<{ value: Scalar; count: number }>[] | undefined {
  const counts = new Map<Scalar, number>();
  for (const row of rows) {
    const value = (row[name] ?? null) as Scalar;
    counts.set(value, (counts.get(value) ?? 0) + 1);
    if (counts.size > CONNECTOR_LIMITS_V1.maximumSummaryGroups) return undefined;
  }
  return [...counts].map(([value, count]) => ({ value, count }))
    .sort((left, right) => right.count - left.count || compareValues(left.value, right.value));
}

function compareBy(field: string, order: 'asc' | 'desc') {
  return (left: Record<string, unknown>, right: Record<string, unknown>): number => {
    const a = (left[field] ?? null) as Scalar;
    const b = (right[field] ?? null) as Scalar;
    if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
    return order === 'asc' ? compareValues(a, b) : compareValues(b, a);
  };
}

function compareValues(a: Scalar, b: Scalar): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const [x, y] = typeof a === typeof b ? [a, b] : [String(a), String(b)];
  return x < y ? -1 : 1;
}

function valueAt(value: unknown, pointer: string): unknown {
  let current = value;
  for (const encoded of pointer.split('/').slice(1)) {
    if (!isRecord(current)) return undefined;
    current = current[encoded.replace(/~1/g, '/').replace(/~0/g, '~')];
  }
  return current;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
