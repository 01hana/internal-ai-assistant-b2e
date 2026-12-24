export type SemanticSignalGroup = 'resource' | 'intent' | 'metric';

export interface CustomerCapabilityPackV1 {
  readonly version: '1';
  readonly packId: string;
  readonly packVersion: string;
  readonly customerId: string;
  readonly integrationId: string;
  readonly hostApps: readonly string[];
  readonly active: boolean;
  readonly capabilities: readonly CapabilityDefinitionV1[];
  readonly bindings: readonly CapabilityBindingV1[];
}

export interface CapabilityDefinitionV1 {
  readonly version: '1';
  readonly capabilityKey: string;
  readonly active: boolean;
  readonly kind: 'READ_ONLY_TOOL';
  readonly safeLabel: string;
  readonly semanticProfiles: readonly CapabilitySemanticMetadataV1[];
  readonly followUpSemanticEvidence?: Readonly<{ readonly version: '1'; readonly targetTerms: readonly string[] }>;
  readonly parameters: readonly CapabilityParameterDefinitionV1[];
  /**
   * Feature 018 D10: at least one of these parameters must have a value (for example a record number or a date), so a
   * list Tool is never asked for everything; otherwise the Assistant asks for one (`MISSING_REQUIRED_FILTER`).
   */
  readonly requireOneOf?: readonly string[];
}

export interface CapabilitySemanticMetadataV1 {
  readonly version: '1';
  readonly locale: string;
  readonly aliases: readonly string[];
  readonly examples: readonly string[];
  readonly resourceTerms: readonly string[];
  readonly intentTerms: readonly string[];
  readonly metricTerms: readonly string[];
  readonly requiredSignalGroups: readonly SemanticSignalGroup[];
}

export interface EnumCapabilityParameterValueV1 {
  readonly value: string;
  readonly aliases: readonly string[];
  /**
   * Feature 018 D4, `timeRange` only: the Tool output for this period already compares it with this period (for
   * example `this_week` with `last_week`), so a question naming both periods can be answered with this value.
   */
  readonly comparesWith?: string;
}

/** Feature 019 D2: one calendar period a query covered, with the dates the answer states (Asia/Taipei). */
export interface QueryPeriodV1 {
  /** The parameter's first semantic term (for example a date field's name). */
  readonly term: string;
  /** The period's name in words (今天、本週…). */
  readonly label: string;
  readonly start: string;
  readonly end: string;
  /** The period is current and its data runs to today, not to its last day. */
  readonly toDate?: true;
}

export interface EnumCapabilityParameterV1 {
  readonly version: '1';
  readonly parameterName: string;
  readonly type: 'enum';
  readonly required: boolean;
  readonly semanticTerms: readonly string[];
  readonly values: readonly EnumCapabilityParameterValueV1[];
  /**
   * Feature 018 D9: the values are calendar periods (`DATE_RANGE_PERIODS`). The model and the rule-based matcher only
   * choose a period; a binding's `DATE_RANGE` mappings turn it into dates the server computes.
   */
  readonly dateRange?: true;
  /**
   * Feature 019 D2: the dates an answer states for this parameter's calendar period when it is not a `dateRange`
   * (for example the period of a statistic): `full` for the whole period, `to_date` to stop a current period at today.
   * Absent: no dates are stated. A `dateRange` parameter always states the dates it queried.
   */
  readonly periodDates?: 'full' | 'to_date';
  /**
   * Feature 019 D4, period parameters only (`timeRange` or `dateRange`): what to do when the question names no period.
   * `{ default }` queries that period; `'ask'` asks the user to choose one of the declared periods. At most one
   * parameter of a capability declares it.
   */
  readonly whenUnspecified?: WhenUnspecifiedV1;
}

/** Feature 019 D4: the period to use, or to ask for, when a question names none. */
export type WhenUnspecifiedV1 = Readonly<{ default: string }> | 'ask';

/** Feature 019 D4: one period the user may choose when asked (its canonical value and its name in words). */
export interface PeriodChoiceV1 {
  readonly value: string;
  readonly label: string;
}

export interface BoundedStringCapabilityParameterV1 {
  readonly version: '1';
  readonly parameterName: string;
  readonly type: 'bounded_string';
  readonly required: boolean;
  readonly semanticTerms: readonly string[];
  readonly maxLength: number;
  readonly tokenSyntax: 'SAFE_IDENTIFIER';
  readonly prefixes: readonly string[];
}

export type CapabilityParameterDefinitionV1 =
  | EnumCapabilityParameterV1
  | BoundedStringCapabilityParameterV1;

export interface CapabilityBindingSemanticConstraintV1 {
  readonly version: '1';
  readonly parameterName: string;
  readonly operator: 'ENUM_VALUE_IN';
  readonly allowedValues: readonly string[];
}

export interface CapabilityToolTargetV1 {
  readonly kind: 'TOOL';
  readonly toolKey: string;
  readonly toolVersion: string;
}

export interface CapabilityParameterMappingV1 {
  readonly version: '1';
  readonly targetArgument: string;
  readonly source: 'CANONICAL_PARAMETER';
  readonly parameterName: string;
}

export interface CapabilityBoundConstantMappingV1 {
  readonly version: '1';
  readonly targetArgument: string;
  readonly source: 'BOUND_CONSTANT';
  readonly value: string | number | boolean;
}

/**
 * Feature 018 D9: the first (`start`) or last (`end`) day of a `dateRange` parameter's period in Asia/Taipei. `date`
 * (default) sends `YYYY-MM-DD`; `datetime` sends `YYYY-MM-DDT00:00:00+08:00` for the start and
 * `YYYY-MM-DDT23:59:59+08:00` for the end, for upstreams that read a bare date as UTC midnight.
 */
export interface CapabilityDateRangeMappingV1 {
  readonly version: '1';
  readonly targetArgument: string;
  readonly source: 'DATE_RANGE';
  readonly parameterName: string;
  readonly bound: 'start' | 'end';
  readonly format?: 'date' | 'datetime';
}

export type CapabilityBindingMappingV1 =
  | CapabilityParameterMappingV1
  | CapabilityBoundConstantMappingV1
  | CapabilityDateRangeMappingV1;

export interface CapabilityBindingV1 {
  readonly version: '1';
  readonly bindingId: string;
  readonly bindingVersion: string;
  readonly active: boolean;
  readonly capabilityKey: string;
  readonly semanticConstraints: readonly CapabilityBindingSemanticConstraintV1[];
  readonly target: CapabilityToolTargetV1;
  readonly mappings: readonly CapabilityBindingMappingV1[];
}

export interface ScopedCapabilityCatalogV1 {
  readonly version: '1';
  readonly packId: string;
  readonly packVersion: string;
  readonly customerId: string;
  readonly integrationId: string;
  readonly hostApp: string;
  readonly capabilities: readonly CapabilityDefinitionV1[];
  readonly bindings: readonly CapabilityBindingV1[];
}

export type CapabilityCatalogScope = Readonly<{
  customerId: string;
  integrationId: string;
  hostApp: string;
}>;

export type CapabilityCatalogResolution =
  | Readonly<{ available: true; catalog: ScopedCapabilityCatalogV1 }>
  | Readonly<{ available: false; reasonCode: 'NO_ACTIVE_CAPABILITY_PACK' }>;

export interface CapabilityRefV1 {
  readonly packId: string;
  readonly packVersion: string;
  readonly capabilityKey: string;
  readonly safeLabel: string;
}

export type CanonicalParameterValueV1 = string | number | boolean;

export type CapabilityResolutionResultV1 =
  | {
      readonly version: '1';
      readonly outcome: 'RESOLVED';
      readonly capability: CapabilityRefV1;
      readonly parameters: Readonly<Record<string, CanonicalParameterValueV1>>;
      readonly bindingRef: { readonly bindingId: string; readonly bindingVersion: string };
      readonly toolCandidate: {
        readonly key: string;
        readonly version: string;
        readonly arguments: Readonly<Record<string, unknown>>;
        readonly reason: 'customer_capability_binding';
        /** Feature 019 D2: the calendar periods of the query with their dates, for the answer to state. */
        readonly periods?: readonly QueryPeriodV1[];
      };
    }
  | {
      readonly version: '1';
      readonly outcome: 'NEEDS_CLARIFICATION';
      readonly reasonCode: 'CAPABILITY_NOT_RECOGNIZED';
      readonly missingParameters: readonly [];
      readonly invalidParameters: readonly [];
      readonly conflictingParameters: readonly [];
    }
  | {
      readonly version: '1';
      readonly outcome: 'NEEDS_CLARIFICATION';
      /** LLM_CAPABILITY_DISCOVERY (Feature 013 US2): the model judged the question to ask what the Assistant can do. */
      readonly reasonCode: 'LLM_NO_MATCH' | 'LLM_NO_ALLOWED_TOOL' | 'LLM_SELECTION_FAILED' | 'LLM_CAPABILITY_DISCOVERY'
        | 'LLM_OUT_OF_SCOPE_SUBJECT' | 'LLM_UNCLEAR_SUBJECT' | 'LLM_UNSUPPORTED_PERIOD' | 'LLM_UNSUPPORTED_COMPARISON'
        | 'LLM_UNSUPPORTED_RECORD' | 'LLM_UNSUPPORTED_LIST';
      readonly missingParameters: readonly [];
      readonly invalidParameters: readonly [];
      readonly conflictingParameters: readonly [];
    }
  | {
      readonly version: '1';
      readonly outcome: 'NEEDS_CLARIFICATION';
      readonly capability: CapabilityRefV1;
      readonly reasonCode: 'PARAMETER_ISSUES';
      readonly missingParameters: readonly string[];
      readonly invalidParameters: readonly { readonly parameterName: string; readonly reasonCode: string }[];
      readonly conflictingParameters: readonly { readonly parameterName: string; readonly candidateCount: number }[];
    }
  | {
      readonly version: '1';
      readonly outcome: 'NEEDS_CLARIFICATION';
      readonly capability: CapabilityRefV1;
      /** Feature 018 D10: none of the capability's `requireOneOf` parameters has a value; they are listed as missing. */
      readonly reasonCode: 'MISSING_REQUIRED_FILTER';
      readonly missingParameters: readonly string[];
      readonly invalidParameters: readonly [];
      readonly conflictingParameters: readonly [];
    }
  | {
      readonly version: '1';
      readonly outcome: 'NEEDS_CLARIFICATION';
      readonly capability: CapabilityRefV1;
      /**
       * Feature 019 D4: the question names no period and the period parameter declares `whenUnspecified: 'ask'`. The
       * other parameters are already validated; choosing one of `choices` completes the query without the model.
       */
      readonly reasonCode: 'PERIOD_UNSPECIFIED';
      readonly missingParameters: readonly [string];
      readonly invalidParameters: readonly [];
      readonly conflictingParameters: readonly [];
      readonly parameters: Readonly<Record<string, CanonicalParameterValueV1>>;
      readonly choices: readonly PeriodChoiceV1[];
    }
  | {
      readonly version: '1';
      readonly outcome: 'CAPABILITY_UNAVAILABLE';
      readonly capability: CapabilityRefV1;
      readonly parameters: Readonly<Record<string, CanonicalParameterValueV1>>;
      readonly reasonCode: 'NO_COMPATIBLE_ACTIVE_BINDING';
    }
  | {
      readonly version: '1';
      readonly outcome: 'AMBIGUOUS';
      readonly reasonCode: 'MULTIPLE_CAPABILITIES';
      readonly candidates: readonly CapabilityRefV1[];
    };
