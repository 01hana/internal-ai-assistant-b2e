import { Injectable } from '@nestjs/common';
import { AnswerDecisionStatus, ExecutionDecision, NoAnswerReason, RiskLevel } from '../../generated/prisma/enums';
import { AssistantReadonlyRuntimeResult } from '../runtime/runtime.types';
import { AssistantPlanningResult } from '../planning/assistant-planning.types';
import { EvidenceConflictResult } from './evidence-conflict-detector.service';
import { GUIDANCE_REASONS, toolFailureAnswer } from './assistant-guidance';

export type AssistantSafeGateDecision =
  | {
      kind: 'clarification';
      status: typeof AnswerDecisionStatus.clarification_required;
      question: string;
      reason: NoAnswerReason;
      clarificationReason: string;
      candidateRefs: unknown[];
      blocking: boolean;
    }
  | {
      kind: 'no_answer';
      status: typeof AnswerDecisionStatus.no_answer | typeof AnswerDecisionStatus.permission_denied | typeof AnswerDecisionStatus.tool_failed;
      noAnswerReason: NoAnswerReason;
      answer: string;
      delta: string;
      errorCode?: string;
      permissionDeniedReason?: string;
      toolFailureReason?: string;
      conflictReason?: string;
      conflictFieldPaths?: string[];
      conflictEvidenceRefIds?: string[];
    };

// Feature 018 D2–D4: selection outcomes that end before any Tool runs. The reason sentences live in assistant-guidance;
// the message service adds what the actor may query instead (D6).
const UNSUPPORTED_SELECTIONS: ReadonlySet<string> = new Set(['LLM_OUT_OF_SCOPE_SUBJECT', 'LLM_UNSUPPORTED_PERIOD',
  'LLM_UNSUPPORTED_COMPARISON', 'LLM_UNSUPPORTED_RECORD', 'LLM_UNSUPPORTED_LIST']);

@Injectable()
export class NoAnswerGateService {
  evaluatePreRuntime(planningResult: AssistantPlanningResult): AssistantSafeGateDecision | undefined {
    const resolution = planningResult.queryUnderstanding.capabilityResolution;
    const selectionReason = resolution?.outcome === 'NEEDS_CLARIFICATION' ? resolution.reasonCode : undefined;
    if (selectionReason === 'LLM_NO_MATCH' || selectionReason === 'LLM_NO_ALLOWED_TOOL' || selectionReason === 'LLM_SELECTION_FAILED') {
      const answer = GUIDANCE_REASONS[selectionReason];
      return { kind: 'no_answer', status: AnswerDecisionStatus.no_answer,
        noAnswerReason: NoAnswerReason.no_evidence, answer, delta: answer };
    }
    if (selectionReason && UNSUPPORTED_SELECTIONS.has(selectionReason)) {
      const answer = GUIDANCE_REASONS[selectionReason];
      return { kind: 'no_answer', status: AnswerDecisionStatus.no_answer, noAnswerReason: NoAnswerReason.unsupported_scope,
        answer, delta: answer };
    }
    if (selectionReason === 'LLM_UNCLEAR_SUBJECT') {
      return { kind: 'clarification', status: AnswerDecisionStatus.clarification_required, question: GUIDANCE_REASONS.LLM_UNCLEAR_SUBJECT,
        reason: NoAnswerReason.ambiguous_query, clarificationReason: 'UNCLEAR_SUBJECT', candidateRefs: [], blocking: true };
    }
    const blockingNeed = planningResult.queryUnderstanding.clarificationNeeds.find((need) => need.blocking);
    const shouldClarifyReadOnly =
      planningResult.executionPlan.riskAssessment === RiskLevel.low &&
      (planningResult.executionPlan.decision === ExecutionDecision.clarify ||
        planningResult.queryUnderstanding.confidence < 0.7 ||
        planningResult.queryUnderstanding.clarificationNeeds.length > 0);

    if (!blockingNeed && !shouldClarifyReadOnly) {
      return undefined;
    }

    const need = blockingNeed ?? planningResult.queryUnderstanding.clarificationNeeds[0];
    const reason = toNoAnswerReason(need?.reason, planningResult.queryUnderstanding.confidence);
    return {
      kind: 'clarification',
      status: AnswerDecisionStatus.clarification_required,
      question: toClarificationQuestion(need?.reason, need?.question),
      reason,
      clarificationReason: need?.reason ?? (planningResult.queryUnderstanding.confidence < 0.7 ? 'low_confidence' : 'ambiguous_query'),
      candidateRefs: Array.isArray(need?.candidateRefs) ? need.candidateRefs : [],
      blocking: need?.blocking ?? true
    };
  }

  evaluatePostRuntime(input: {
    runtimeResult: AssistantReadonlyRuntimeResult;
    evidenceRefCount: number;
  }): AssistantSafeGateDecision | undefined {
    if (input.runtimeResult.toolLifecycle === 'failed') {
      return {
        kind: 'no_answer',
        status: AnswerDecisionStatus.no_answer,
        noAnswerReason: NoAnswerReason.tool_failure,
        answer: toolFailureAnswer(input.runtimeResult.connectorErrorCode).text,
        delta: toolFailureAnswer(input.runtimeResult.connectorErrorCode).delta,
        errorCode: input.runtimeResult.connectorErrorCode,
        toolFailureReason: input.runtimeResult.connectorErrorCode
      };
    }

    if (input.runtimeResult.toolLifecycle === 'blocked') {
      return {
        kind: 'no_answer',
        status: AnswerDecisionStatus.permission_denied,
        noAnswerReason: NoAnswerReason.permission_denied,
        answer: '目前權限不足，無法取得足夠 evidence 來回答這個問題。',
        delta: '目前權限不足，無法取得足夠 evidence',
        permissionDeniedReason: input.runtimeResult.deniedReason
      };
    }

    if (input.runtimeResult.toolLifecycle === 'completed' && input.evidenceRefCount === 0) {
      return {
        kind: 'no_answer',
        status: AnswerDecisionStatus.no_answer,
        noAnswerReason: NoAnswerReason.no_evidence,
        answer: '目前沒有足夠 evidence 可以回答這個問題。',
        delta: '目前沒有足夠 evidence 可以回答'
      };
    }

    return undefined;
  }

  evaluateEvidenceConflict(conflict: EvidenceConflictResult): AssistantSafeGateDecision | undefined {
    if (!conflict.hasConflict) {
      return undefined;
    }

    return {
      kind: 'no_answer',
      status: AnswerDecisionStatus.no_answer,
      noAnswerReason: NoAnswerReason.evidence_conflict,
      answer: '目前 evidence 之間有衝突，無法產生確定答案。',
      delta: '目前 evidence 之間有衝突',
      conflictReason: conflict.conflictReason,
      conflictFieldPaths: conflict.conflictFieldPaths,
      conflictEvidenceRefIds: conflict.evidenceRefIds
    };
  }
}

function toNoAnswerReason(reason: string | undefined, confidence: number): NoAnswerReason {
  if (reason === 'missing_page_context') {
    return NoAnswerReason.missing_page_context;
  }
  if (reason === 'multiple_candidates' || reason === 'ambiguous_reference' || reason === 'entity_conflict') {
    return NoAnswerReason.ambiguous_query;
  }
  if (confidence < 0.7) {
    return NoAnswerReason.low_confidence;
  }

  return NoAnswerReason.ambiguous_query;
}

function toClarificationQuestion(reason: string | undefined, fallbackQuestion: string | undefined): string {
  if (reason === 'multiple_candidates' || reason === 'ambiguous_reference') {
    return '你選取了多筆資料，請指定要查詢哪一筆。';
  }
  if (reason === 'missing_page_context') {
    return '請指定要查詢的資料，或在頁面上選取單一資料。';
  }

  return fallbackQuestion ?? '請提供更明確的查詢目標，例如訂單號 SO-10001。';
}
