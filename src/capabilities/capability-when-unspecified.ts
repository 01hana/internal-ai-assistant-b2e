// Feature 019 D4: what a capability does when the question names no period. A period parameter may declare
// `whenUnspecified`: a default period to query, or `'ask'` to let the user choose one of its periods. Pure functions.
import type {
  CanonicalParameterValueV1,
  CapabilityDefinitionV1,
  EnumCapabilityParameterV1,
  PeriodChoiceV1
} from './capability-pack.types';
import { DATE_RANGE_PERIOD_LABELS } from './capability-parameter-values';

export type UnspecifiedPeriodV1 =
  | Readonly<{ kind: 'NONE' }>
  | Readonly<{ kind: 'DEFAULT'; parameterName: string; value: string }>
  | Readonly<{ kind: 'ASK'; parameterName: string; choices: readonly PeriodChoiceV1[] }>;

const NONE: UnspecifiedPeriodV1 = Object.freeze({ kind: 'NONE' });

/** The capability's period parameter that declares `whenUnspecified` (at most one), if any. */
export function whenUnspecifiedParameter(capability: CapabilityDefinitionV1): EnumCapabilityParameterV1 | undefined {
  return capability.parameters.find((parameter): parameter is EnumCapabilityParameterV1 =>
    parameter.type === 'enum' && parameter.whenUnspecified !== undefined);
}

/**
 * What to do about the declared period when `parameters` (the values the question gave) has none. A period that is
 * one of several `requireOneOf` conditions is only needed when no other condition has a value: a question naming a
 * record number is not about a period.
 */
export function unspecifiedPeriod(capability: CapabilityDefinitionV1,
  parameters: Readonly<Record<string, unknown>>): UnspecifiedPeriodV1 {
  const parameter = whenUnspecifiedParameter(capability);
  if (!parameter || has(parameters, parameter.parameterName)) return NONE;
  if (capability.requireOneOf?.includes(parameter.parameterName) &&
    capability.requireOneOf.some((name) => name !== parameter.parameterName && has(parameters, name))) return NONE;
  const declared = parameter.whenUnspecified!;
  if (declared !== 'ask') return Object.freeze({ kind: 'DEFAULT', parameterName: parameter.parameterName, value: declared.default });
  return Object.freeze({ kind: 'ASK', parameterName: parameter.parameterName,
    choices: Object.freeze(parameter.values.map((value) => Object.freeze({ value: value.value, label: periodLabel(value.value, value.aliases) }))) });
}

/** The parameters with the asked period filled in, for the choice the user picked. */
export function withChosenPeriod(parameters: Readonly<Record<string, CanonicalParameterValueV1>>, parameterName: string,
  value: string): Readonly<Record<string, CanonicalParameterValueV1>> {
  return Object.freeze({ ...parameters, [parameterName]: value });
}

function periodLabel(value: string, aliases: readonly string[]): string {
  return (DATE_RANGE_PERIOD_LABELS as Readonly<Record<string, string>>)[value] ?? aliases[0] ?? value;
}

function has(values: Readonly<Record<string, unknown>>, name: string): boolean {
  return Object.prototype.hasOwnProperty.call(values, name) && values[name] !== undefined;
}
