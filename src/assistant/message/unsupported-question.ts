import type { CapabilityResolutionResultV1 } from '../../capabilities/capability-pack.types';

export type UnsupportedQuestionReasonCode = 'CAPABILITY_NOT_RECOGNIZED' | 'LLM_NO_MATCH' | 'LLM_UNSUPPORTED_RECORD' | 'LLM_UNSUPPORTED_LIST';

/** Questions no current Tool can answer, worth reviewing as demand for a new capability (Feature 018 adds record and list). */
const UNSUPPORTED_REASONS: ReadonlySet<string> = new Set(['CAPABILITY_NOT_RECOGNIZED', 'LLM_NO_MATCH', 'LLM_UNSUPPORTED_RECORD', 'LLM_UNSUPPORTED_LIST']);

/**
 * Feature 013 US5: the reason a typed question counts as unsupported, or undefined when it does not.
 * Clarifiable supported questions (PARAMETER_ISSUES, MULTIPLE_CAPABILITIES), model failures
 * (LLM_NO_ALLOWED_TOOL, LLM_SELECTION_FAILED), capability discovery and clicked choices are not collected.
 */
export function unsupportedQuestionReason(resolution: CapabilityResolutionResultV1 | undefined,
  fromDeclaredChoice: boolean): UnsupportedQuestionReasonCode | undefined {
  if (fromDeclaredChoice || resolution?.outcome !== 'NEEDS_CLARIFICATION') return undefined;
  return UNSUPPORTED_REASONS.has(resolution.reasonCode) ? resolution.reasonCode as UnsupportedQuestionReasonCode : undefined;
}
