import type { CanonicalParameterValueV1, CapabilityParameterDefinitionV1 } from './capability-pack.types';

// Pure canonical parameter value rules (no Nest), shared by the parameter resolver, binding rules and offline validation.

const SAFE_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/;

export function validateCapabilityCanonicalValue(
  definition: CapabilityParameterDefinitionV1,
  value: unknown
): CanonicalParameterValueV1 | undefined {
  return normalizeCandidate(definition, value);
}

export function normalizeCandidate(
  definition: CapabilityParameterDefinitionV1,
  candidate: unknown
): CanonicalParameterValueV1 | undefined {
  if (typeof candidate !== 'string') return undefined;
  const value = candidate.normalize('NFKC').trim();
  if (definition.type === 'enum') {
    const semantic = normalizeSemantic(value);
    const match = definition.values.find((entry) => normalizeSemantic(entry.value) === semantic ||
      entry.aliases.some((alias) => normalizeSemantic(alias) === semantic));
    return match?.value;
  }
  if (value.length === 0 || value.length > definition.maxLength || !SAFE_IDENTIFIER.test(value)) return undefined;
  if (definition.prefixes.length > 0 && !definition.prefixes.some((prefix) => value.startsWith(prefix))) return undefined;
  return value;
}

export function normalizeSemantic(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\p{P}\p{S}\s]+/gu, ' ').trim();
}
