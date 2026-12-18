import { NoAnswerGateService } from '../../src/assistant/answer/no-answer-gate.service';
import { determinePlanningDecision } from '../../src/assistant/planning/assistant-planning.service';
import { AnswerDecisionStatus, ExecutionDecision, NoAnswerReason } from '../../src/generated/prisma/enums';

// Feature 018 D2–D4: another or unclear subject, an unavailable period or comparison ends before any Tool runs.
const resolution = (reasonCode: string) => ({ version: '1', outcome: 'NEEDS_CLARIFICATION', reasonCode,
  missingParameters: [], invalidParameters: [], conflictingParameters: [] });
const planning = (reasonCode: string) => ({
  queryUnderstanding: { capabilityResolution: resolution(reasonCode), clarificationNeeds: [], confidence: 1 },
  executionPlan: { riskAssessment: 'low', decision: 'clarify' }
}) as never;
const understanding = (reasonCode: string) => ({ capabilityResolution: resolution(reasonCode), clarificationNeeds: [],
  confidence: 1, candidateTools: [], taskType: 'general_lookup' }) as never;

describe('Subject scope and period decisions before the runtime', () => {
  const gate = new NoAnswerGateService();

  it('answers a question about another company with an unsupported-scope no-answer', () => {
    expect(determinePlanningDecision(understanding('LLM_OUT_OF_SCOPE_SUBJECT'))).toBe(ExecutionDecision.no_answer);
    expect(gate.evaluatePreRuntime(planning('LLM_OUT_OF_SCOPE_SUBJECT'))).toEqual(expect.objectContaining({
      kind: 'no_answer', status: AnswerDecisionStatus.no_answer, noAnswerReason: NoAnswerReason.unsupported_scope,
      answer: expect.stringContaining('只能查詢你登入公司範圍內的資料') }));
  });

  it.each([
    ['LLM_UNSUPPORTED_PERIOD', '這個期間'],
    ['LLM_UNSUPPORTED_COMPARISON', '請分開詢問'],
    ['LLM_UNSUPPORTED_RECORD', '單號或編號'],
    ['LLM_UNSUPPORTED_LIST', '明細清單']
  ])('answers %s with an unsupported-scope no-answer', (reasonCode, text) => {
    expect(determinePlanningDecision(understanding(reasonCode))).toBe(ExecutionDecision.no_answer);
    expect(gate.evaluatePreRuntime(planning(reasonCode))).toEqual(expect.objectContaining({
      kind: 'no_answer', noAnswerReason: NoAnswerReason.unsupported_scope, answer: expect.stringContaining(text) }));
  });

  it('asks which subject is meant when it cannot be told apart from the signed-in company', () => {
    expect(determinePlanningDecision(understanding('LLM_UNCLEAR_SUBJECT'))).toBe(ExecutionDecision.clarify);
    expect(gate.evaluatePreRuntime(planning('LLM_UNCLEAR_SUBJECT'))).toEqual(expect.objectContaining({
      kind: 'clarification', status: AnswerDecisionStatus.clarification_required, clarificationReason: 'UNCLEAR_SUBJECT',
      question: expect.stringContaining('目前的資料以登入公司整體計算'), blocking: true }));
  });
});
