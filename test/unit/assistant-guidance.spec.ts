import { GUIDANCE_REASONS, guidanceText, PAGE_CLARIFICATION_REASONS, toolFailureAnswer } from '../../src/assistant/answer/assistant-guidance';

// Feature 018 D6: the reason first, then what the actor may query now.
describe('assistant guidance text', () => {
  const available = [
    { label: '工單統計', contents: ['新增', '完工'], periods: ['今天', '本週'] },
    { label: '庫存', contents: [], periods: [] }
  ];

  it('lists each available capability with its periods after the reason', () => {
    expect(guidanceText(GUIDANCE_REASONS.LLM_UNSUPPORTED_PERIOD, available)).toBe(
      '目前沒有能查詢這個期間的資料。\n\n目前可以查詢：\n・工單統計（今天、本週）\n・庫存');
  });

  it('says nothing can be queried when the actor has no capability', () => {
    expect(guidanceText(GUIDANCE_REASONS.LLM_NO_MATCH, [])).toBe(
      '目前沒有能回答這個問題的資料。\n\n目前沒有你可以使用的查詢功能；如需使用，請向系統管理者申請權限。');
    expect(guidanceText(GUIDANCE_REASONS.LLM_NO_ALLOWED_TOOL, [])).toBe('目前沒有你可以使用的查詢功能；如需使用，請向系統管理者申請權限。');
  });

  it('has a reason for every pre-runtime outcome and leaves page clarifications alone', () => {
    for (const code of ['LLM_NO_MATCH', 'LLM_NO_ALLOWED_TOOL', 'LLM_SELECTION_FAILED', 'LLM_OUT_OF_SCOPE_SUBJECT', 'LLM_UNCLEAR_SUBJECT',
      'LLM_UNSUPPORTED_PERIOD', 'LLM_UNSUPPORTED_COMPARISON', 'LLM_UNSUPPORTED_RECORD', 'LLM_UNSUPPORTED_LIST',
      'QUERY_SCOPE_DENY', 'QUERY_SCOPE_CLARIFY']) {
      expect(GUIDANCE_REASONS[code]).toMatch(/。$/);
    }
    expect(PAGE_CLARIFICATION_REASONS.has('missing_page_context')).toBe(true);
  });

  it('asks for a narrower query only when the list was too large', () => {
    expect(toolFailureAnswer('CONNECTOR_RESPONSE_TOO_LARGE').text).toContain('請縮小範圍');
    expect(toolFailureAnswer('TOOL_EXECUTION_FAILED').text).toBe('目前無法取得工具結果，因此不能產生確定答案。請稍後再試或改用其他查詢條件。');
    expect(toolFailureAnswer(undefined).delta).toBe('目前無法取得工具結果');
  });
});
