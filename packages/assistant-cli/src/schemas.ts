import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';
import { type Diagnostics, pointer } from './diagnostics';

export type SchemaName = 'assistant-config' | 'tool-definition' | 'provision-bundle' | 'deploy-profile';

const ajv = new Ajv({ allErrors: true, strict: true });
const validators = new Map<SchemaName, ValidateFunction>();

/** Reports every JSON Schema violation of `value` as `SCHEMA_INVALID`; returns whether the value conforms. */
export function checkSchema(name: SchemaName, value: unknown, file: string, diagnostics: Diagnostics): boolean {
  const validate = validator(name);
  if (validate(value)) return true;
  for (const error of validate.errors ?? []) diagnostics.add(file, errorPointer(error), 'SCHEMA_INVALID', errorMessage(error));
  return false;
}

function validator(name: SchemaName): ValidateFunction {
  let validate = validators.get(name);
  if (!validate) {
    validate = ajv.compile(JSON.parse(readFileSync(join(packageRoot(), 'schemas', `${name}.v1.schema.json`), 'utf8')));
    validators.set(name, validate);
  }
  return validate;
}

function errorPointer(error: ErrorObject): string {
  const property = error.keyword === 'additionalProperties' ? (error.params as { additionalProperty?: string }).additionalProperty
    : error.keyword === 'required' ? (error.params as { missingProperty?: string }).missingProperty : undefined;
  return property === undefined ? error.instancePath : `${error.instancePath}${pointer(property)}`;
}

function errorMessage(error: ErrorObject): string {
  if (error.keyword === 'additionalProperties') return '不允許的欄位';
  if (error.keyword === 'required') return '缺少必要欄位';
  if (error.keyword === 'const' || error.keyword === 'enum') return `值必須是 ${JSON.stringify((error.params as { allowedValue?: unknown; allowedValues?: unknown }).allowedValue ?? (error.params as { allowedValues?: unknown }).allowedValues)}`;
  return `${error.keyword}：${error.message ?? '不符合 schema'}`;
}

/** The installed package root (holds `schemas/`), found from the compiled file location. */
function packageRoot(): string {
  let directory = __dirname;
  while (!existsSync(join(directory, 'package.json'))) {
    const parent = dirname(directory);
    if (parent === directory) throw new Error('找不到 assistant-cli 套件目錄');
    directory = parent;
  }
  return directory;
}
