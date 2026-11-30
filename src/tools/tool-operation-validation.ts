import type { NamedOperationValidationResult, RegisteredToolDefinition, ToolJsonSchema } from './tool-registry.types';

// Pure Tool operation validation (no Nest, no Prisma), shared by ToolRegistryService and offline validation (assistant-cli).

const MAX_ARGUMENT_KEYS = 32;
export const MAX_ARGUMENT_DEPTH = 4;
export const MAX_ARRAY_ITEMS = 100;
export const MAX_ARGUMENT_STRING_LENGTH = 512;
export const MAX_ARGUMENT_BYTES = 16 * 1024;
const PROHIBITED_ARGUMENT_KEY = /(sql|url|uri|path|query|command|credential|password|secret|token|connectorcontextref|connectorkey|adapterkey|endpoint)/i;
const PROHIBITED_ARGUMENT_VALUE = /(^|\s)(select|insert|update|delete|drop|alter|create|exec(?:ute)?)\s|https?:\/\/|^(?:\/|\.\.?\/|\?)|\b(?:bearer|basic)\s+|(?:^|\s)(?:curl|wget|bash|sh|powershell)\s/i;

/** Stored Tool schemas are plain JSON; only object schemas are kept, with `required` reduced to its string entries. */
export function normalizeToolJsonSchema(schema: unknown): ToolJsonSchema {
  if (!isRecord(schema)) return { required: [] };
  return {
    ...schema,
    required: Array.isArray(schema.required) ? schema.required.filter((field): field is string => typeof field === 'string') : []
  };
}

/** Validates a named Tool operation candidate: bounded, safe arguments that match the Tool input schema exactly. */
export function validateNamedToolOperation(tool: RegisteredToolDefinition, candidate: unknown): NamedOperationValidationResult {
  if (!isRecord(candidate) || !isRecord(candidate.arguments)) {
    return invalidNamedOperation();
  }

  const argumentsValue = candidate.arguments;
  if (!isBoundedSafeArguments(argumentsValue) || !validateSchemaValue(tool.inputSchema, argumentsValue, true)) {
    return invalidNamedOperation();
  }

  const copiedArguments = deepFreezeCopy(argumentsValue) as Readonly<Record<string, unknown>>;
  const argumentKeys = Object.freeze(Object.keys(copiedArguments).sort());
  return {
    valid: true,
    operation: Object.freeze({
      canonicalToolKey: tool.key,
      schemaVersion: tool.version,
      arguments: copiedArguments
    }),
    safeInputSummary: Object.freeze({
      canonicalToolKey: tool.key,
      schemaVersion: tool.version,
      argumentKeys,
      argumentCount: argumentKeys.length
    })
  };
}

function invalidNamedOperation(): NamedOperationValidationResult {
  return {
    valid: false,
    deniedReason: 'schema_invalid',
    schemaErrorReason: 'invalid_operation_arguments'
  };
}

function isBoundedSafeArguments(value: Record<string, unknown>): boolean {
  try {
    if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_ARGUMENT_BYTES) {
      return false;
    }
  } catch {
    return false;
  }

  const state = { keys: 0, items: 0 };
  return inspectArgumentValue(value, 1, state);
}

function inspectArgumentValue(value: unknown, depth: number, state: { keys: number; items: number }): boolean {
  if (depth > MAX_ARGUMENT_DEPTH) {
    return false;
  }
  if (typeof value === 'string') {
    return value.length <= MAX_ARGUMENT_STRING_LENGTH && !PROHIBITED_ARGUMENT_VALUE.test(value);
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value === 'boolean' || value === null) {
    return true;
  }
  if (Array.isArray(value)) {
    state.items += value.length;
    return state.items <= MAX_ARRAY_ITEMS && value.every((entry) => inspectArgumentValue(entry, depth + 1, state));
  }
  if (!isRecord(value)) {
    return false;
  }

  for (const [key, entry] of Object.entries(value)) {
    state.keys += 1;
    if (
      state.keys > MAX_ARGUMENT_KEYS ||
      !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) ||
      PROHIBITED_ARGUMENT_KEY.test(key) ||
      !inspectArgumentValue(entry, depth + 1, state)
    ) {
      return false;
    }
  }
  return true;
}

function validateSchemaValue(schema: unknown, value: unknown, root = false): boolean {
  if (!isRecord(schema)) {
    return false;
  }

  const schemaType = schema.type;
  if (schemaType !== undefined && typeof schemaType !== 'string') {
    return false;
  }
  if (schema.enum !== undefined && (!Array.isArray(schema.enum) || !schema.enum.some((entry) => isJsonEqual(entry, value)))) {
    return false;
  }

  const expectedType = schemaType ?? (root ? 'object' : undefined);
  if (expectedType === 'object') {
    if (!isRecord(value) || !isRecord(schema.properties)) {
      return false;
    }
    const required = Array.isArray(schema.required) ? schema.required : [];
    if (!required.every((field) => typeof field === 'string' && Object.prototype.hasOwnProperty.call(value, field))) {
      return false;
    }
    for (const [key, entry] of Object.entries(value)) {
      if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) {
        return false;
      }
      if (!validateSchemaValue(schema.properties[key], entry)) {
        return false;
      }
    }
    return true;
  }
  if (expectedType === 'array') {
    if (!Array.isArray(value) || !isNonNegativeInteger(schema.minItems) || !isNonNegativeInteger(schema.maxItems)) {
      return false;
    }
    if (value.length < schema.minItems || value.length > schema.maxItems || !isRecord(schema.items)) {
      return false;
    }
    return value.every((entry) => validateSchemaValue(schema.items, entry));
  }
  if (expectedType === 'string') {
    if (typeof value !== 'string') return false;
    if (schema.minLength !== undefined && (!isNonNegativeInteger(schema.minLength) || value.length < schema.minLength)) return false;
    if (schema.maxLength !== undefined && (!isNonNegativeInteger(schema.maxLength) || value.length > schema.maxLength)) return false;
    if (schema.pattern !== undefined) {
      if (typeof schema.pattern !== 'string') return false;
      try {
        if (!new RegExp(schema.pattern).test(value)) return false;
      } catch {
        return false;
      }
    }
    return true;
  }
  if (expectedType === 'number' || expectedType === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value) || (expectedType === 'integer' && !Number.isInteger(value))) return false;
    if (schema.minimum !== undefined && (typeof schema.minimum !== 'number' || value < schema.minimum)) return false;
    if (schema.maximum !== undefined && (typeof schema.maximum !== 'number' || value > schema.maximum)) return false;
    return true;
  }
  if (expectedType === 'boolean') return typeof value === 'boolean';
  if (expectedType === 'null') return value === null;
  return false;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isJsonEqual(left: unknown, right: unknown): boolean {
  try {
    return JSON.stringify(left) === JSON.stringify(right);
  } catch {
    return false;
  }
}

function deepFreezeCopy(value: unknown): unknown {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((entry) => deepFreezeCopy(entry)));
  }
  if (isRecord(value)) {
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, deepFreezeCopy(entry)])));
  }
  return value;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
