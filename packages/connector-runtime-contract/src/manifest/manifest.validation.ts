import { isConnectorErrorCode } from '../errors';
import { CONNECTOR_LIMITS_V1, validateBoundedJsonValue } from '../limits';
import type { ConnectorContractParseResult } from '../wire';
import type {
  ArgumentMappingV1,
  ClosedJsonSchemaV1,
  ConnectorOperationManifestEntryV1,
  ConnectorOperationManifestV1,
  DeclarativeExtractionV1,
  ReadRequestProfileV1,
  FixedJsonBodyV1,
  FixedQueryValuesV1,
  ListSummaryV1,
  NormalizedRelativePath,
  ResponseValidationProfileV1
} from './manifest.types';

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
// Structured fields are later addressed as dotted paths by Result Policy and Evidence.
const STRUCTURED_FIELD_SEGMENT = /^[A-Za-z][A-Za-z0-9_]{0,127}$/;
const SEMVER = /^[0-9]+\.[0-9]+\.[0-9]+$/;
const RELATIVE_PATH = /^\/(?!\/)(?!.*[?#\\:])[A-Za-z0-9._~!$&'()*+,;=@%/-]*$/;
const JSON_POINTER = /^(?:\/(?:[^~/]|~0|~1)*)+$/;
const SCALAR_TYPES = new Set(['string', 'integer', 'number', 'boolean']);
const CONVERSIONS = new Set(['string', 'integer', 'number', 'boolean', 'non_negative_integer']);
const RESPONSE_VALIDATION_PROFILES: ReadonlySet<ResponseValidationProfileV1> = new Set(['FULL_CLOSED_SCHEMA_V1', 'DECLARED_POINTERS_V1']);

export function parseConnectorOperationManifestV1(input: unknown): ConnectorContractParseResult<ConnectorOperationManifestV1> {
  if (!isExactObject(input, ['version', 'connectorKey', 'operations']) || input.version !== '1' ||
      !isIdentifier(input.connectorKey) || !Array.isArray(input.operations) || input.operations.length < 1 || input.operations.length > 100) return failure();
  const operations: ConnectorOperationManifestEntryV1[] = [];
  const identities = new Set<string>();
  for (const candidate of input.operations) {
    const parsed = parseOperation(candidate);
    if (!parsed) return failure();
    const identity = `${parsed.operationKey}\0${parsed.contractVersion}`;
    if (identities.has(identity)) return failure();
    identities.add(identity);
    operations.push(parsed);
  }
  return ok(deepFreeze({ version: '1', connectorKey: input.connectorKey, operations }) as unknown as ConnectorOperationManifestV1);
}

function parseOperation(value: unknown): ConnectorOperationManifestEntryV1 | undefined {
  const keys = ['operationKey', 'contractVersion', 'inputSchema', 'upstreamServiceRef', 'request', 'credentialProfileRef',
    'readOnly', 'response', 'limits', 'errorMap', 'readinessDependency'];
  if (!isExactObject(value, keys) || !isIdentifier(value.operationKey) || typeof value.contractVersion !== 'string' || !SEMVER.test(value.contractVersion) ||
      !isIdentifier(value.upstreamServiceRef) || !isIdentifier(value.credentialProfileRef) || value.readOnly !== true || !isIdentifier(value.readinessDependency)) return undefined;
  const inputSchema = parseSchema(value.inputSchema);
  if (!inputSchema) return undefined;
  const request = parseRequest(value.request, inputSchema);
  const response = parseResponse(value.response);
  const limits = parseLimits(value.limits, response?.listSummary !== undefined);
  const errorMap = parseErrorMap(value.errorMap);
  if (!request || !response || !limits || !errorMap) return undefined;
  return deepFreeze({
    operationKey: value.operationKey, contractVersion: value.contractVersion, inputSchema,
    upstreamServiceRef: value.upstreamServiceRef, request, credentialProfileRef: value.credentialProfileRef,
    readOnly: true, response, limits, errorMap, readinessDependency: value.readinessDependency
  });
}

function parseRequest(value: unknown, inputSchema: ClosedJsonSchemaV1): ReadRequestProfileV1 | undefined {
  if (!isPlainJsonObject(value) || typeof value.profile !== 'string' || typeof value.path !== 'string' || !isNormalizedRelativePath(value.path)) return undefined;
  if (value.profile === 'GET_QUERY_V1') {
    if (!isExactObject(value, ['profile', 'path', 'fixedQuery', 'argumentMappings'])) return undefined;
    const fixedQuery = parseFixedQuery(value.fixedQuery);
    if (!fixedQuery) return undefined;
    const mappings = parseMappings(value.argumentMappings, 'query', inputSchema);
    if (!mappings) return undefined;
    return deepFreeze({ profile: 'GET_QUERY_V1', path: value.path as NormalizedRelativePath, fixedQuery, argumentMappings: mappings });
  }
  if (value.profile === 'POST_QUERY_JSON_V1') {
    if (!isExactObject(value, ['profile', 'path', 'fixedBody', 'argumentMappings'])) return undefined;
    const fixedBody = parseFixedBody(value.fixedBody);
    if (!fixedBody) return undefined;
    const mappings = parseMappings(value.argumentMappings, 'body', inputSchema);
    if (!mappings) return undefined;
    return deepFreeze({ profile: 'POST_QUERY_JSON_V1', path: value.path as NormalizedRelativePath, fixedBody, argumentMappings: mappings });
  }
  return undefined;
}

function parseMappings(value: unknown, target: 'query' | 'body', schema: ClosedJsonSchemaV1): readonly ArgumentMappingV1[] | undefined {
  if (!Array.isArray(value) || value.length > 64 || schema.type !== 'object') return undefined;
  const mappings: ArgumentMappingV1[] = [];
  const argumentsSeen = new Set<string>();
  const namesSeen = new Set<string>();
  for (const mapping of value) {
    if (!isExactObject(mapping, ['argument', 'target', 'name', 'scalarType']) || !isIdentifier(mapping.argument) || mapping.target !== target ||
        !isIdentifier(mapping.name) || typeof mapping.scalarType !== 'string' || !SCALAR_TYPES.has(mapping.scalarType) ||
        argumentsSeen.has(mapping.argument) || namesSeen.has(mapping.name)) return undefined;
    const argumentSchema = schema.properties.find((property) => property.name === mapping.argument)?.schema;
    if (!argumentSchema || argumentSchema.type !== mapping.scalarType) return undefined;
    argumentsSeen.add(mapping.argument);
    namesSeen.add(mapping.name);
    mappings.push(mapping as unknown as ArgumentMappingV1);
  }
  return deepFreeze(mappings);
}

function parseResponse(value: unknown): ConnectorOperationManifestEntryV1['response'] | undefined {
  if (!isPlainJsonObject(value) || !hasOnlyKeys(value, ['validationProfile', 'acceptedHttpStatuses', 'acceptedApplicationCodes', 'applicationCodePointer', 'contentType', 'schema', 'extraction', 'structuredOutputSchema', 'structuredOutputPointer', 'listSummary']) ||
      !['acceptedHttpStatuses', 'acceptedApplicationCodes', 'contentType', 'schema', 'extraction'].every((key) => key in value) ||
      value.contentType !== 'application/json' || !isIntegerArray(value.acceptedHttpStatuses, 100, 599) ||
      !isIntegerArray(value.acceptedApplicationCodes, 0, 999_999) ||
      value.validationProfile !== undefined && !isResponseValidationProfile(value.validationProfile) ||
      value.applicationCodePointer !== undefined && (typeof value.applicationCodePointer !== 'string' || !JSON_POINTER.test(value.applicationCodePointer))) return undefined;
  const summarized = value.listSummary !== undefined;
  const schema = parseSchema(value.schema, 0, summarized ? CONNECTOR_LIMITS_V1.maximumSummarizedArrayItems : CONNECTOR_LIMITS_V1.maximumArrayItems);
  const structuredOutputSchema = value.structuredOutputSchema === undefined ? undefined : parseSchema(value.structuredOutputSchema);
  const extraction = parseExtractions(value.extraction, structuredOutputSchema !== undefined || summarized);
  const listSummary = summarized && schema ? parseListSummary(value.listSummary, schema) : undefined;
  // The structured output starts at the response root, or at structuredOutputPointer (through object properties only).
  const structuredStart = !schema || value.structuredOutputPointer === undefined ? schema
    : typeof value.structuredOutputPointer === 'string' && JSON_POINTER.test(value.structuredOutputPointer)
      ? objectPropertySchema(schema, value.structuredOutputPointer) : undefined;
  if (!schema || !extraction || value.structuredOutputSchema !== undefined && !structuredOutputSchema ||
      value.structuredOutputPointer !== undefined && (!structuredOutputSchema || !structuredStart) ||
      structuredOutputSchema && (value.validationProfile !== 'FULL_CLOSED_SCHEMA_V1' || extraction.length !== 0 ||
        !isSchemaSubset(structuredOutputSchema, structuredStart!))) return undefined;
  if (summarized && (!listSummary || structuredOutputSchema || extraction.length !== 0 ||
      value.validationProfile !== 'FULL_CLOSED_SCHEMA_V1')) return undefined;
  return deepFreeze({
    ...(value.validationProfile === undefined ? {} : { validationProfile: value.validationProfile }),
    acceptedHttpStatuses: value.acceptedHttpStatuses,
    acceptedApplicationCodes: value.acceptedApplicationCodes,
    ...(value.applicationCodePointer === undefined ? {} : { applicationCodePointer: value.applicationCodePointer }),
    contentType: 'application/json', schema, extraction,
    ...(structuredOutputSchema ? { structuredOutputSchema } : {}),
    ...(value.structuredOutputPointer !== undefined ? { structuredOutputPointer: value.structuredOutputPointer as string } : {}),
    ...(listSummary ? { listSummary } : {})
  });
}

const SUMMARY_SCALARS = new Set(['string', 'integer', 'number', 'boolean']);

function parseListSummary(value: unknown, schema: ClosedJsonSchemaV1): ListSummaryV1 | undefined {
  if (!isPlainJsonObject(value) || !hasOnlyKeys(value, ['itemsPointer', 'maxItems', 'fields', 'groupCounts', 'sortBy', 'totalPointer']) ||
      typeof value.itemsPointer !== 'string' || !JSON_POINTER.test(value.itemsPointer) ||
      !validOptionalInteger(value.maxItems, 1, CONNECTOR_LIMITS_V1.maximumSummaryItems) || value.maxItems === undefined) return undefined;
  const item = listItemSchema(schema, value.itemsPointer);
  if (!item) return undefined;
  const scalar = (name: unknown): name is string => typeof name === 'string' &&
    SUMMARY_SCALARS.has(item.properties.find((property) => property.name === name)?.schema.type ?? '');
  const names = (list: unknown, minimum: number): list is readonly string[] => Array.isArray(list) && list.length >= minimum &&
    list.length <= 32 && new Set(list).size === list.length && list.every(scalar);
  if (!names(value.fields, 1) || value.groupCounts !== undefined && !names(value.groupCounts, 1)) return undefined;
  if (value.groupCounts !== undefined && value.groupCounts.some((name) =>
    item.properties.find((property) => property.name === name)!.schema.type === 'number')) return undefined;
  let sortBy: ListSummaryV1['sortBy'];
  if (value.sortBy !== undefined) {
    if (!isExactObject(value.sortBy, ['field', 'order']) || !scalar(value.sortBy.field) ||
        (value.sortBy.order !== 'asc' && value.sortBy.order !== 'desc')) return undefined;
    sortBy = { field: value.sortBy.field, order: value.sortBy.order };
  }
  if (value.totalPointer !== undefined) {
    const total = typeof value.totalPointer === 'string' && JSON_POINTER.test(value.totalPointer)
      ? objectPropertySchema(schema, value.totalPointer) : undefined;
    if (!total || total.type !== 'integer' || total.nullable === true) return undefined;
  }
  return deepFreeze({
    itemsPointer: value.itemsPointer, maxItems: value.maxItems as number, fields: value.fields,
    ...(value.groupCounts === undefined ? {} : { groupCounts: value.groupCounts }),
    ...(sortBy ? { sortBy } : {}),
    ...(value.totalPointer === undefined ? {} : { totalPointer: value.totalPointer as string })
  });
}

type ObjectSchemaV1 = Extract<ClosedJsonSchemaV1, { type: 'object' }>;

/** The schema a pointer reaches through object properties only (never into an array). */
function objectPropertySchema(schema: ClosedJsonSchemaV1, pointer: string): ClosedJsonSchemaV1 | undefined {
  let current: ClosedJsonSchemaV1 | undefined = schema;
  for (const encoded of pointer.split('/').slice(1)) {
    if (current?.type !== 'object') return undefined;
    const key = encoded.replace(/~1/g, '/').replace(/~0/g, '~');
    current = current.properties.find((property) => property.name === key)?.schema;
  }
  return current;
}

/** Item schema of the summarized array: an array of objects reached through object properties only. */
function listItemSchema(schema: ClosedJsonSchemaV1, itemsPointer: string): ObjectSchemaV1 | undefined {
  const current = objectPropertySchema(schema, itemsPointer);
  return current?.type === 'array' && current.items.type === 'object' ? current.items : undefined;
}

/** Output field holding the counts per value of a grouped field: `status` → `countsByStatus`. */
export function groupCountsField(name: string): string {
  return `countsBy${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

/** The closed output shape of a summarized operation: what the Connector returns and the Tool definition describes. */
export function listSummaryOutputSchema(response: ConnectorOperationManifestEntryV1['response']): ClosedJsonSchemaV1 | undefined {
  const summary = response.listSummary;
  const item = summary ? listItemSchema(response.schema, summary.itemsPointer) : undefined;
  if (!summary || !item) return undefined;
  const field = (name: string) => item.properties.find((property) => property.name === name)!.schema;
  const properties: { name: string; schema: ClosedJsonSchemaV1 }[] = [
    { name: 'totalCount', schema: { type: 'integer', minimum: 0 } },
    { name: 'truncated', schema: { type: 'boolean' } },
    { name: 'items', schema: { type: 'array', maxItems: summary.maxItems, items: {
      type: 'object', additionalProperties: false,
      properties: summary.fields.map((name) => ({ name, schema: field(name) })),
      required: summary.fields.filter((name) => item.required.includes(name))
    } } }
  ];
  // One top-level array per grouped field keeps the summary within the Result Policy depth limit.
  for (const name of summary.groupCounts ?? []) {
    properties.push({ name: groupCountsField(name), schema: {
      type: 'array', maxItems: CONNECTOR_LIMITS_V1.maximumSummaryGroups, items: {
        type: 'object', additionalProperties: false, required: ['value', 'count'],
        properties: [
          { name: 'value', schema: { ...field(name), nullable: true } as ClosedJsonSchemaV1 },
          { name: 'count', schema: { type: 'integer', minimum: 1 } }
        ]
      }
    } });
  }
  return deepFreeze({ type: 'object', additionalProperties: false, properties, required: properties.map((property) => property.name) });
}

function parseExtractions(value: unknown, allowEmpty = false): readonly DeclarativeExtractionV1[] | undefined {
  if (!Array.isArray(value) || value.length < (allowEmpty ? 0 : 1) || value.length > 64) return undefined;
  const targets = new Set<string>();
  const result: DeclarativeExtractionV1[] = [];
  for (const item of value) {
    if (!isPlainJsonObject(item) || !isIdentifier(item.targetField) || targets.has(item.targetField)) return undefined;
    if (item.source === undefined || item.source === 'response_pointer') {
      const keys = item.source === undefined ? ['sourcePointer', 'targetField', 'conversion'] : ['source', 'sourcePointer', 'targetField', 'conversion'];
      if (!isExactObject(item, keys) || typeof item.sourcePointer !== 'string' || !JSON_POINTER.test(item.sourcePointer) ||
          typeof item.conversion !== 'string' || !CONVERSIONS.has(item.conversion)) return undefined;
    } else if (item.source === 'operation_key') {
      if (!isExactObject(item, ['source', 'targetField', 'conversion']) || item.conversion !== 'string') return undefined;
    } else if (item.source === 'fixed_query') {
      if (!isExactObject(item, ['source', 'queryName', 'targetField', 'conversion']) || !isIdentifier(item.queryName) || item.conversion !== 'string') return undefined;
    } else {
      return undefined;
    }
    targets.add(item.targetField);
    result.push(item as unknown as DeclarativeExtractionV1);
  }
  return deepFreeze(result);
}

function isSchemaSubset(output: ClosedJsonSchemaV1, wire: ClosedJsonSchemaV1): boolean {
  if (output.type !== wire.type) return false;
  if (output.type === 'object' && wire.type === 'object') {
    const wireFields = new Map(wire.properties.map((item) => [item.name, item.schema]));
    return output.properties.every((item) => {
      if (!STRUCTURED_FIELD_SEGMENT.test(item.name) ||
        /(?:authorization|cookie|credential|password|secret|token|api[_-]?key|rawresponse|connectorcontext)/i.test(item.name)) return false;
      const source = wireFields.get(item.name);
      return source !== undefined && isSchemaSubset(item.schema, source);
    });
  }
  if (output.type === 'array' && wire.type === 'array') {
    return output.maxItems <= wire.maxItems && isSchemaSubset(output.items, wire.items);
  }
  return true;
}

function parseLimits(value: unknown, summarized = false): ConnectorOperationManifestEntryV1['limits'] | undefined {
  const keys = ['maxRequestBytes', 'maxResponseBytes', 'maxDepth', 'maxItems', 'maxStringLength', 'timeoutMs'];
  if (!isExactObject(value, keys)) return undefined;
  const bounds: readonly [string, number][] = [
    ['maxRequestBytes', CONNECTOR_LIMITS_V1.invocationRequestBytes],
    ['maxResponseBytes', summarized ? CONNECTOR_LIMITS_V1.summarizedUpstreamResponseBytes : CONNECTOR_LIMITS_V1.upstreamResponseBytes],
    ['maxDepth', CONNECTOR_LIMITS_V1.maximumJsonDepth], ['maxItems', summarized ? CONNECTOR_LIMITS_V1.maximumSummarizedArrayItems : CONNECTOR_LIMITS_V1.maximumArrayItems],
    ['maxStringLength', CONNECTOR_LIMITS_V1.maximumStringLength], ['timeoutMs', CONNECTOR_LIMITS_V1.maximumTransportBudgetMs]
  ];
  if (!bounds.every(([key, maximum]) => Number.isInteger(value[key]) && (value[key] as number) >= 1 && (value[key] as number) <= maximum)) return undefined;
  return deepFreeze(value) as unknown as ConnectorOperationManifestEntryV1['limits'];
}

function parseErrorMap(value: unknown): ConnectorOperationManifestEntryV1['errorMap'] | undefined {
  if (!isPlainJsonObject(value) || Object.keys(value).length > 64) return undefined;
  if (!Object.entries(value).every(([key, code]) => isIdentifier(key) && isConnectorErrorCode(code))) return undefined;
  return deepFreeze(Object.entries(value).map(([sourceCode, connectorCode]) => ({ sourceCode, connectorCode }))) as ConnectorOperationManifestEntryV1['errorMap'];
}

function parseSchema(value: unknown, depth = 0, maxArrayItems: number = CONNECTOR_LIMITS_V1.maximumArrayItems): ClosedJsonSchemaV1 | undefined {
  if (!isPlainJsonObject(value) || depth > CONNECTOR_LIMITS_V1.maximumJsonDepth || typeof value.type !== 'string') return undefined;
  if (value.type === 'object') {
    if (!isExactObject(value, ['type', 'properties', 'required', 'additionalProperties']) || value.additionalProperties !== false ||
        !isPlainJsonObject(value.properties) || Object.keys(value.properties).length > CONNECTOR_LIMITS_V1.maximumObjectKeys ||
        !Array.isArray(value.required) || !value.required.every(isIdentifier) || new Set(value.required).size !== value.required.length) return undefined;
    const properties: { name: string; schema: ClosedJsonSchemaV1 }[] = [];
    for (const [key, schema] of Object.entries(value.properties)) {
      if (!isIdentifier(key) || ['__proto__', 'prototype', 'constructor'].includes(key)) return undefined;
      const parsed = parseSchema(schema, depth + 1, maxArrayItems);
      if (!parsed) return undefined;
      properties.push({ name: key, schema: parsed });
    }
    if (!value.required.every((key) => properties.some((property) => property.name === key))) return undefined;
    return deepFreeze({ type: 'object', properties, required: value.required, additionalProperties: false });
  }
  if (value.type === 'string') {
    if (!hasOnlyKeys(value, ['type', 'minLength', 'maxLength', 'nullable']) || !validOptionalNullable(value.nullable) || !validOptionalInteger(value.minLength, 0, CONNECTOR_LIMITS_V1.maximumStringLength) ||
        !validOptionalInteger(value.maxLength, 1, CONNECTOR_LIMITS_V1.maximumStringLength) ||
        typeof value.minLength === 'number' && typeof value.maxLength === 'number' && value.minLength > value.maxLength) return undefined;
    return deepFreeze(value) as unknown as ClosedJsonSchemaV1;
  }
  if (value.type === 'integer' || value.type === 'number') {
    if (!hasOnlyKeys(value, ['type', 'minimum', 'maximum', 'nullable']) || !validOptionalNullable(value.nullable) || !validOptionalNumber(value.minimum) || !validOptionalNumber(value.maximum) ||
        typeof value.minimum === 'number' && typeof value.maximum === 'number' && value.minimum > value.maximum) return undefined;
    return deepFreeze(value) as unknown as ClosedJsonSchemaV1;
  }
  if (value.type === 'boolean') return hasOnlyKeys(value, ['type', 'nullable']) && validOptionalNullable(value.nullable) ? deepFreeze(value) as unknown as ClosedJsonSchemaV1 : undefined;
  if (value.type === 'array') {
    if (!isExactObject(value, ['type', 'items', 'maxItems']) || !Number.isInteger(value.maxItems) || (value.maxItems as number) < 1 ||
        (value.maxItems as number) > maxArrayItems) return undefined;
    const items = parseSchema(value.items, depth + 1, maxArrayItems);
    return items ? deepFreeze({ type: 'array', items, maxItems: value.maxItems as number }) : undefined;
  }
  return undefined;
}

function parseFixedQuery(value: unknown): FixedQueryValuesV1 | undefined {
  if (!isPlainJsonObject(value) || Object.keys(value).length > 64 || !Object.entries(value).every(([key, item]) => isIdentifier(key) && typeof item === 'string' && item.length <= 1_024)) return undefined;
  return deepFreeze(Object.entries(value).map(([name, item]) => ({ name, value: item as string }))) as unknown as FixedQueryValuesV1;
}
function parseFixedBody(value: unknown): FixedJsonBodyV1 | undefined {
  if (!isPlainJsonObject(value) || Object.keys(value).length > 64 || !Object.entries(value).every(([key, item]) => isIdentifier(key) &&
    (item === null || typeof item === 'string' || typeof item === 'boolean' || typeof item === 'number' && Number.isFinite(item))) || !validateBoundedJsonValue(value)) return undefined;
  return deepFreeze(Object.entries(value).map(([name, item]) => ({ name, value: item as import('../limits').BoundedJsonScalar }))) as unknown as FixedJsonBodyV1;
}
function isIntegerArray(value: unknown, minimum: number, maximum: number): value is readonly number[] {
  return Array.isArray(value) && value.length > 0 && value.length <= 64 && new Set(value).size === value.length &&
    value.every((item) => Number.isInteger(item) && item >= minimum && item <= maximum);
}
function validOptionalInteger(value: unknown, minimum: number, maximum: number): boolean {
  return value === undefined || Number.isInteger(value) && (value as number) >= minimum && (value as number) <= maximum;
}
function validOptionalNumber(value: unknown): boolean { return value === undefined || typeof value === 'number' && Number.isFinite(value); }
function validOptionalNullable(value: unknown): boolean { return value === undefined || value === true; }
function isResponseValidationProfile(value: unknown): value is ResponseValidationProfileV1 {
  return typeof value === 'string' && RESPONSE_VALIDATION_PROFILES.has(value as ResponseValidationProfileV1);
}
function isNormalizedRelativePath(value: string): boolean {
  if (!RELATIVE_PATH.test(value) || value.includes('//') || /%(?:2f|5c)/i.test(value)) return false;
  try {
    return value.split('/').slice(1).every((segment) => {
      const decoded = decodeURIComponent(segment);
      return decoded !== '.' && decoded !== '..' && !decoded.includes('/') && !decoded.includes('\\');
    });
  } catch {
    return false;
  }
}
function isIdentifier(value: unknown): value is string { return typeof value === 'string' && IDENTIFIER.test(value); }
function isPlainJsonObject(value: unknown): value is { readonly [key: string]: unknown } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function hasOnlyKeys(value: { readonly [key: string]: unknown }, keys: readonly string[]): boolean {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
}
function isExactObject(value: unknown, keys: readonly string[]): value is { readonly [key: string]: unknown } {
  return isPlainJsonObject(value) && Object.keys(value).length === keys.length && keys.every((key) => key in value);
}
function failure(): Readonly<{ ok: false; code: 'CONNECTOR_REQUEST_INVALID' }> { return Object.freeze({ ok: false, code: 'CONNECTOR_REQUEST_INVALID' }); }
function ok<T>(value: T): ConnectorContractParseResult<T> { return Object.freeze({ ok: true, value }); }
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as object)) deepFreeze(child);
  }
  return value;
}
