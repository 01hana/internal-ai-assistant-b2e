import type { AvailableCapabilitySummary } from '../../query-understanding/capability-overview-text';

// Feature 018 D6: every refusal or clarification says why, and what this actor can ask about instead.

/** The reason sentence of each pre-runtime refusal (capability selection or query scope). */
export const GUIDANCE_REASONS: Readonly<Record<string, string>> = Object.freeze({
  LLM_NO_MATCH: '目前沒有能回答這個問題的資料。',
  LLM_NO_ALLOWED_TOOL: '目前沒有你可以使用的查詢功能。',
  LLM_SELECTION_FAILED: '這次無法判斷要查詢哪一項資料，請換個說法再問一次。',
  LLM_OUT_OF_SCOPE_SUBJECT: '目前只能查詢你登入公司範圍內的資料；問題中提到的其他公司、廠商或對象無法查詢。',
  LLM_UNCLEAR_SUBJECT: '無法確認你提到的對象是否屬於你登入的公司。目前的資料以登入公司整體計算；如果要查詢登入公司的資料，請不指定該對象再問一次。',
  LLM_UNSUPPORTED_PERIOD: '目前沒有能查詢這個期間的資料。',
  LLM_UNSUPPORTED_COMPARISON: '目前無法在同一個問題中比較這兩個期間；請分開詢問各期間的數字。',
  LLM_UNSUPPORTED_RECORD: '目前無法依單號或編號查詢單筆資料。',
  LLM_UNSUPPORTED_LIST: '目前的查詢功能只提供統計數字，無法列出明細清單。',
  QUERY_SCOPE_DENY: '目前只能查詢你登入公司範圍內的資料；這個問題提到的範圍無法查詢。',
  QUERY_SCOPE_CLARIFY: '無法確認你要查詢的範圍是否屬於你登入的公司。如果要查詢登入公司的資料，請不指定其他對象再問一次。',
  CLARIFY_CAPABILITY: '請補充要查詢的資料或條件。'
});

/** Clarifications about the page selection itself: the capability list would not help there. */
export const PAGE_CLARIFICATION_REASONS: ReadonlySet<string> = new Set([
  'missing_page_context', 'multiple_candidates', 'ambiguous_reference', 'entity_conflict'
]);

const AVAILABLE_HEADING = '目前可以查詢：';
const NOTHING_AVAILABLE = '目前沒有你可以使用的查詢功能；如需使用，請向系統管理者申請權限。';

/** The reason, then what this actor may query now (already filtered by Customer, policy and permission). */
export function guidanceText(reason: string, available: readonly AvailableCapabilitySummary[]): string {
  if (available.length === 0) return reason === GUIDANCE_REASONS.LLM_NO_ALLOWED_TOOL ? NOTHING_AVAILABLE : `${reason}\n\n${NOTHING_AVAILABLE}`;
  const lines = available.map((capability) =>
    `・${capability.label}${capability.periods.length > 0 ? `（${capability.periods.join('、')}）` : ''}`);
  return `${reason}\n\n${AVAILABLE_HEADING}\n${lines.join('\n')}`;
}
