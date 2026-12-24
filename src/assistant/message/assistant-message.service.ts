import { AssistantExperienceService } from '../../assistant-experience/assistant-experience.service';
import type { CapabilityResolutionResultV1 } from '../../capabilities/capability-pack.types';
import type { AssistantSuggestionV1 } from '../sse/assistant-sse.types';
import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { AuditWriterService } from '../../audit/audit-writer.service';
import { ActionDraftService } from '../../approvals/action-draft.service';
import { ApprovalRequestService } from '../../approvals/approval-request.service';
import { EscalationRequestService } from '../../approvals/escalation-request.service';
import { AttachedEvidence, EvidenceRefService } from '../../evidence/evidence-ref.service';
import { Prisma } from '../../generated/prisma/client';
import { createCustomerScopeFromHostIntegrationContext } from '../../host-integration/host-integration-request.factory';
import type { CustomerScope } from '../../identity/customer-scope.types';
import { unsupportedQuestionReason } from './unsupported-question';
import { AnswerDecisionStatus, AssistantMessageRole, NoAnswerReason, RiskLevel } from '../../generated/prisma/enums';
import { ReviewItemService } from '../../feedback/review-item.service';
import { RetrievalService } from '../../retrieval/retrieval.service';
import { AnswerDecisionService, toSafeBundleMetadata } from '../answer/answer-decision.service';
import { ClarificationQuestionService, periodChoiceId } from '../answer/clarification-question.service';
import { EvidenceConflictDetectorService, NormalizedEvidenceFact } from '../answer/evidence-conflict-detector.service';
import { NoAnswerGateService } from '../answer/no-answer-gate.service';
import { AssistantContextStateService } from '../context/assistant-context-state.service';
import { toPageContextAuditMetadata, toPageContextPersistence } from '../page-context/page-context.mapper';
import { AssistantPlanningService } from '../planning/assistant-planning.service';
import { AssistantPlanningResult } from '../planning/assistant-planning.types';
import { AssistantReadonlyRuntimeService } from '../runtime/assistant-readonly-runtime.service';
import { createGroundedAnswerInput } from '../runtime/grounded-answer-input.types';
import { AssistantSessionService } from '../session/assistant-session.service';
import { AssistantSseEventBuilder } from '../sse/assistant-sse-event.builder';
import { AssistantSseEventRecord } from '../sse/assistant-sse.types';
import { AssistantMessageRepository } from './assistant-message.repository';
import { SendAssistantMessageInput } from './assistant-message.types';
import { HybridRetrievalCoordinatorService } from '../grounding/hybrid-retrieval-coordinator.service';
import { GroundedContextBundleService } from '../grounding/grounded-context-bundle.service';
import { PriorGroundedContextService } from '../grounding/prior-grounded-context.service';
import type { GroundedContextBundleV1 } from '../grounding/grounded-context-bundle.types';
import { GroundedRetrievalAuditService } from '../grounding/grounded-retrieval-audit.service';
import { GenerationEligibilityService } from '../generation/generation-eligibility.service';
import { GenerationContextProjectorService } from '../generation/generation-context-projector.service';
import { GroundedGenerationPromptService } from '../generation/grounded-generation-prompt.service';
import { GroundedAnswerFinalizerService } from '../generation/grounded-answer-finalizer.service';
import { ToolAnswerComposer } from '../generation/tool-answer-composer';
import { LlmExecutionService } from '../../llm/llm-execution.service';
import type { LlmProviderMetadata } from '../../llm/llm-provider.interface';
import { createSseEvent } from '../../common/sse/sse-event.helper';
import { QueryScopeValidationService } from '../../query-scope/query-scope-validation.service';
import type { QueryScopeDecision } from '../../query-scope/query-scope.types';
import { extractExplicitPriorEvidenceRecall } from '../../capabilities/follow-up-semantic-evidence';
import { LlmToolSelectionService } from '../../query-understanding/llm-tool-selection.service';
import { GUIDANCE_REASONS, guidanceText, PAGE_CLARIFICATION_REASONS, toolFailureAnswer } from '../answer/assistant-guidance';

@Injectable()
export class AssistantMessageService {
  constructor(
    private readonly sessionService: AssistantSessionService,
    private readonly messageRepository: AssistantMessageRepository,
    private readonly planningService: AssistantPlanningService,
    private readonly readonlyRuntimeService: AssistantReadonlyRuntimeService,
    private readonly retrievalService: RetrievalService,
    private readonly evidenceRefService: EvidenceRefService,
    private readonly answerDecisionService: AnswerDecisionService,
    private readonly noAnswerGateService: NoAnswerGateService,
    private readonly evidenceConflictDetector: EvidenceConflictDetectorService,
    private readonly clarificationQuestionService: ClarificationQuestionService,
    private readonly reviewItemService: ReviewItemService,
    private readonly contextStateService: AssistantContextStateService,
    private readonly actionDraftService: ActionDraftService,
    private readonly approvalRequestService: ApprovalRequestService,
    private readonly escalationRequestService: EscalationRequestService,
    private readonly auditWriter: AuditWriterService,
    private readonly sseEventBuilder: AssistantSseEventBuilder,
    private readonly groundedCoordinator: HybridRetrievalCoordinatorService,
    private readonly groundedBundleService: GroundedContextBundleService,
    private readonly priorGroundedContext: PriorGroundedContextService,
    private readonly groundedAudit: GroundedRetrievalAuditService,
    private readonly generationEligibility: GenerationEligibilityService,
    private readonly generationContextProjector: GenerationContextProjectorService,
    private readonly generationPrompt: GroundedGenerationPromptService,
    private readonly groundedAnswerFinalizer: GroundedAnswerFinalizerService,
    private readonly llmExecution: LlmExecutionService,
    private readonly queryScopeValidation: QueryScopeValidationService,
    /** Always injected by Nest; optional only so hand-built unit-test services stay valid. */
    @Optional() private readonly experience?: AssistantExperienceService,
    @Optional() private readonly toolSelection?: LlmToolSelectionService
  ) {}

  /**
   * Feature 018 D6: a refusal or clarification with its reason, what this actor may query now, and the
   * configured quick replies as suggestions. Falls back to the reason alone when the list cannot be built.
   */
  private async guidance(host: SendAssistantMessageInput['hostIntegrationContext'], reason: string):
    Promise<{ text: string; suggestions?: readonly AssistantSuggestionV1[] }> {
    const available = this.toolSelection ? await this.toolSelection.describeAvailable(host).catch(() => undefined) : undefined;
    return { text: available ? guidanceText(reason, available) : reason, ...await this.experienceSuggestions(host) };
  }

  /**
   * Feature 013 US2: suggestions after a capability overview (scenario 1) or an unrecognized question
   * (scenario 8). Every other outcome returns no suggestions.
   */
  private async experienceSuggestions(host: SendAssistantMessageInput['hostIntegrationContext']):
    Promise<{ suggestions?: readonly AssistantSuggestionV1[] }> {
    if (!this.experience) return {};
    const suggestions = await this.experience.buildCapabilityQuickReplies(host);
    return suggestions.length > 0 ? { suggestions } : {};
  }

  /** Feature 013 US3: follow-ups only after an answered request whose declared or resolved tool completed. */
  private async followUpSuggestions(input: SendAssistantMessageInput, planningResult: AssistantPlanningResult,
    status: AnswerDecisionStatus, toolLifecycle: string | undefined): Promise<{ suggestions?: readonly AssistantSuggestionV1[] }> {
    const resolution = planningResult.queryUnderstanding.capabilityResolution;
    if (!this.experience || status !== AnswerDecisionStatus.answered || toolLifecycle !== 'completed' ||
      resolution?.outcome !== 'RESOLVED') return {};
    const suggestions = await this.experience.buildFollowUps(input.hostIntegrationContext,
      resolution.capability.capabilityKey, resolution.parameters);
    return suggestions.length > 0 ? { suggestions } : {};
  }

  private isUnrecognizedCapability(planningResult: { queryUnderstanding: { capabilityResolution?: CapabilityResolutionResultV1 } }): boolean {
    const resolution = planningResult.queryUnderstanding.capabilityResolution;
    return resolution?.outcome === 'NEEDS_CLARIFICATION' &&
      (resolution.reasonCode === 'CAPABILITY_NOT_RECOGNIZED' || resolution.reasonCode === 'LLM_NO_MATCH');
  }

  /** Feature 013 US5: collect a typed question no capability could recognize (see `unsupportedQuestionReason`). */
  private async recordUnsupportedQuestion(input: SendAssistantMessageInput, planningResult: AssistantPlanningResult,
    customerScope: CustomerScope, sessionId: string, userMessageId: string): Promise<void> {
    const reasonCode = unsupportedQuestionReason(planningResult.queryUnderstanding.capabilityResolution, Boolean(input.experienceChoice));
    if (!reasonCode) return;
    await this.reviewItemService.createUnsupportedQuestion({ customerScope, identityContext: input.identityContext,
      requestId: input.requestId, sessionId, userMessageId, reasonCode,
      ...(input.pageContext?.module ? { module: input.pageContext.module } : {}) });
  }

  async sendMessage(input: SendAssistantMessageInput): Promise<AssistantSseEventRecord[]> {
    const customerScope = createCustomerScopeFromHostIntegrationContext(input.hostIntegrationContext);
    const session = await this.sessionService.getVisibleSession(input.sessionId, customerScope);
    const userMessage = await this.messageRepository.createUserMessage({
      customerScope,
      sessionId: session.id,
      requestId: input.requestId,
      content: input.message,
      pageContext: input.pageContext
    });
    await this.sessionService.recordUserMessage(customerScope, session.id, input.message);

    await this.auditWriter.append({
      customerScope,
      requestId: input.requestId,
      sessionId: session.id,
      messageId: userMessage.id,
      eventType: 'message_received',
      metadata: toJsonInput({
        pageContext: toPageContextAuditMetadata(input.pageContext)
      })
    });
    if (input.experienceChoice) {
      await this.auditWriter.append({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: userMessage.id,
        eventType: input.experienceChoice.source === 'quick_reply' ? 'quick_reply_selected'
          : input.experienceChoice.source === 'period' ? 'period_choice_selected' : 'suggestion_selected',
        metadata: toJsonInput({ choiceId: input.experienceChoice.choiceId,
          experienceConfigVersion: input.experienceChoice.configVersion, declaredKind: input.experienceChoice.declared.kind })
      });
    }

    const latestContextState = await this.contextStateService.loadLatest(customerScope, session.id);
    const planningResult = await this.planningService.createPlan({
      identityContext: input.identityContext,
      customerScope,
      requestId: input.requestId,
      sessionId: session.id,
      messageId: userMessage.id,
      text: input.message,
      ...(input.experienceChoice ? { declaredChoice: input.experienceChoice.declared } : {}),
      hostIntegrationContext: input.hostIntegrationContext,
      pageContext: input.pageContext,
      assistantContextState: latestContextState
        ? {
            currentModule: latestContextState.currentModule,
            currentEntityType: latestContextState.currentEntityType,
            currentEntityId: latestContextState.currentEntityId,
            currentPage: latestContextState.currentPage
          }
        : undefined
    });

    const assistantMessage = await this.messageRepository.createPendingAssistantMessage({
      customerScope,
      sessionId: session.id,
      requestId: input.requestId
    });
    this.assertResponseMessageOwnership(assistantMessage, customerScope.customerId, session.id);

    const controlledReply = planningResult.queryUnderstanding.conversationReply;
    if (controlledReply && Array.isArray(planningResult.executionPlan.candidateTools) &&
      planningResult.executionPlan.candidateTools.length === 0 &&
      planningResult.executionPlan.riskAssessment === RiskLevel.low) {
      const decision = await this.answerDecisionService.recordSafeDecision({
        customerScope, requestId: input.requestId, messageId: assistantMessage.id,
        status: AnswerDecisionStatus.answered,
        answer: { text: controlledReply.text, delta: controlledReply.text },
        metadata: toJsonInput({ answerType: 'controlled_conversation', kind: controlledReply.kind }),
        grounding: { covered: false, evidenceRefIds: [], metadata: toJsonInput({
          controlledConversation: true, noBusinessEvidence: true }) }
      });
      await this.messageRepository.completeAssistantMessage({ customerScope, messageId: assistantMessage.id,
        content: controlledReply.text, answerDecision: decision.status });
      await this.auditWriter.append({ customerScope, requestId: input.requestId, sessionId: session.id,
        messageId: assistantMessage.id, eventType: 'answer_generated', decision: decision.status,
        evidenceRefIds: [], metadata: toJsonInput({ answerDecisionId: decision.answerDecisionId,
          kind: controlledReply.kind, controlledConversation: true }) });
      return this.sseEventBuilder.buildAnswerOnlyEvents({ requestId: input.requestId,
        sessionId: session.id, messageId: assistantMessage.id, answerDelta: controlledReply.text,
        finalData: { answerDecision: decision.status, answer: controlledReply.text, evidenceRefs: [],
          ...(controlledReply.kind === 'capability_discovery'
            ? await this.experienceSuggestions(input.hostIntegrationContext) : {}) } });
    }

    const plannedCandidate = Array.isArray(planningResult.executionPlan.candidateTools)
      ? planningResult.executionPlan.candidateTools[0] : undefined;
    let scopeDecision: QueryScopeDecision | undefined;
    if (plannedCandidate && typeof plannedCandidate === 'object' && !Array.isArray(plannedCandidate)) {
      const candidate = plannedCandidate as Record<string, unknown>;
      if (typeof candidate.key === 'string' && typeof candidate.version === 'string') {
        scopeDecision = await this.queryScopeValidation.evaluate({
          customerScope, identityContext: input.identityContext,
          integrationId: input.hostIntegrationContext.integrationId, hostApp: input.hostIntegrationContext.hostApp,
          requestId: input.requestId, sessionId: session.id, sourceMessageId: userMessage.id,
          capabilityKey: typeof candidate.capabilityKey === 'string' ? candidate.capabilityKey : undefined,
          bindingId: typeof candidate.bindingId === 'string' ? candidate.bindingId : undefined,
          toolKey: candidate.key, toolVersion: candidate.version, query: input.message
        });
      }
    } else if (planningResult.queryUnderstanding.preCandidateScopeApplicability &&
      Array.isArray(planningResult.executionPlan.candidateTools) &&
      planningResult.executionPlan.candidateTools.length === 0) {
      scopeDecision = await this.queryScopeValidation.evaluatePreCandidate({
        customerScope, identityContext: input.identityContext,
        integrationId: input.hostIntegrationContext.integrationId, hostApp: input.hostIntegrationContext.hostApp,
        requestId: input.requestId, sessionId: session.id, sourceMessageId: userMessage.id,
        applicability: planningResult.queryUnderstanding.preCandidateScopeApplicability,
        query: input.message
      });
    }
    if (scopeDecision?.outcome === 'DENY' || scopeDecision?.outcome === 'CLARIFY') {
      const clarify = scopeDecision.outcome === 'CLARIFY';
      const guidance = await this.guidance(input.hostIntegrationContext,
        GUIDANCE_REASONS[clarify ? 'QUERY_SCOPE_CLARIFY' : 'QUERY_SCOPE_DENY']);
      const answer = guidance.text;
      const clarification = clarify ? await this.clarificationQuestionService.create({
        customerScope, requestId: input.requestId, sessionId: session.id, messageId: assistantMessage.id,
        identityContext: input.identityContext, question: answer,
        reason: scopeDecision.reason ?? 'QUERY_SCOPE_AMBIGUOUS', candidateRefs: [], blocking: true,
        confidence: planningResult.queryUnderstanding.confidence
      }) : undefined;
      const result = await this.answerDecisionService.recordSafeDecision({
        customerScope, requestId: input.requestId, messageId: assistantMessage.id,
        status: clarify ? AnswerDecisionStatus.clarification_required : AnswerDecisionStatus.permission_denied,
        ...(clarification ? { clarificationQuestionId: clarification.id } : {}),
        ...(!clarify ? { noAnswerReason: NoAnswerReason.permission_denied } : {}),
        answer: { text: answer, delta: answer },
        metadata: toJsonInput({ reason: scopeDecision.reason })
      });
      await this.messageRepository.completeAssistantMessage({
        customerScope, messageId: assistantMessage.id, content: answer, answerDecision: result.status
      });
      return this.sseEventBuilder.buildAnswerOnlyEvents({ requestId: input.requestId,
        sessionId: session.id, messageId: assistantMessage.id, answerDelta: answer,
        finalData: { answerDecision: result.status, answer, evidenceRefs: [],
          ...(guidance.suggestions ? { suggestions: guidance.suggestions } : {}) } });
    }

    const preRuntimeGate = this.noAnswerGateService.evaluatePreRuntime(planningResult);
    if (preRuntimeGate?.kind === 'no_answer') {
      const resolution = planningResult.queryUnderstanding.capabilityResolution;
      const selectionReason = resolution?.outcome === 'NEEDS_CLARIFICATION' ? resolution.reasonCode : undefined;
      const guidance = await this.guidance(input.hostIntegrationContext, preRuntimeGate.answer);
      const answerDecision = await this.answerDecisionService.recordSafeDecision({
        customerScope, requestId: input.requestId, messageId: assistantMessage.id,
        status: preRuntimeGate.status, noAnswerReason: preRuntimeGate.noAnswerReason,
        answer: { text: guidance.text, delta: guidance.text },
        metadata: toJsonInput({ reason: selectionReason })
      });
      await this.messageRepository.completeAssistantMessage({ customerScope,
        messageId: assistantMessage.id, content: answerDecision.answer.text, answerDecision: answerDecision.status });
      await this.auditWriter.append({ customerScope, requestId: input.requestId, sessionId: session.id,
        messageId: assistantMessage.id, eventType: 'answer_generated', decision: answerDecision.status,
        evidenceRefIds: [], metadata: toJsonInput({ answerDecisionId: answerDecision.answerDecisionId,
          reason: selectionReason }) });
      await this.recordUnsupportedQuestion(input, planningResult, customerScope, session.id, userMessage.id);
      return this.sseEventBuilder.buildAnswerOnlyEvents({ requestId: input.requestId,
        sessionId: session.id, messageId: assistantMessage.id, answerDelta: answerDecision.answer.delta,
        finalData: { answerDecision: answerDecision.status, answer: answerDecision.answer.text, evidenceRefs: [],
          ...(guidance.suggestions ? { suggestions: guidance.suggestions } : {}) } });
    }
    if (
      preRuntimeGate?.kind === 'clarification' &&
      shouldApplyPreRuntimeClarificationGate(planningResult.executionPlan.riskAssessment, input.pageContext, preRuntimeGate.clarificationReason)
    ) {
      // Page-selection clarifications stay as they are; every other one also says what can be queried. A question that
      // names no period offers the declared periods as choices instead (Feature 019 D4).
      const unspecified = planningResult.queryUnderstanding.capabilityResolution;
      const periodChoices = unspecified?.outcome === 'NEEDS_CLARIFICATION' && unspecified.reasonCode === 'PERIOD_UNSPECIFIED' &&
        preRuntimeGate.clarificationReason === 'PERIOD_UNSPECIFIED'
        ? unspecified.choices.map((choice, index) => Object.freeze({ id: periodChoiceId(assistantMessage.id, index), label: choice.label,
          capabilityKey: unspecified.capability.capabilityKey,
          parameters: Object.freeze({ ...unspecified.parameters, [unspecified.missingParameters[0]]: choice.value }) }))
        : undefined;
      const guidance = periodChoices
        ? { text: preRuntimeGate.question, suggestions: periodChoices.map(({ id, label }) => ({ id, label })) }
        : PAGE_CLARIFICATION_REASONS.has(preRuntimeGate.clarificationReason)
        ? { text: preRuntimeGate.question, suggestions: undefined }
        : await this.guidance(input.hostIntegrationContext, preRuntimeGate.question);
      const question = guidance.text;
      const clarificationQuestion = await this.clarificationQuestionService.create({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        identityContext: input.identityContext,
        question,
        reason: preRuntimeGate.clarificationReason,
        candidateRefs: preRuntimeGate.candidateRefs,
        blocking: preRuntimeGate.blocking,
        confidence: planningResult.queryUnderstanding.confidence,
        ...(periodChoices ? { periodChoices } : {})
      });

      const clarificationBundle = this.createClarificationBundle(input.message, userMessage.id, planningResult);
      const answerDecision = await this.answerDecisionService.recordSafeDecision({
        customerScope,
        requestId: input.requestId,
        messageId: assistantMessage.id,
        status: AnswerDecisionStatus.clarification_required,
        clarificationQuestionId: clarificationQuestion.id,
        answer: {
          text: question,
          delta: question
        },
        metadata: toJsonInput({
          clarificationQuestionId: clarificationQuestion.id,
          reason: preRuntimeGate.clarificationReason,
          candidateRefCount: preRuntimeGate.candidateRefs.length,
          confidence: planningResult.queryUnderstanding.confidence,
          ...(planningResult.queryUnderstanding.followUpResolution ? { followUpResolution: planningResult.queryUnderstanding.followUpResolution } : {}),
          ...(clarificationBundle ? toSafeBundleMetadata(clarificationBundle) : {})
        })
      });

      await this.messageRepository.completeAssistantMessage({
        customerScope,
        messageId: assistantMessage.id,
        content: answerDecision.answer.text,
        answerDecision: answerDecision.status
      });

      await this.contextStateService.markWaitingClarification({
        customerScope,
        sessionId: session.id,
        pageContext: input.pageContext,
        planningResult,
        toolCallIds: [],
        evidenceRefIds: [],
        clarificationQuestionId: clarificationQuestion.id,
        reason: preRuntimeGate.clarificationReason,
        question,
        candidateRefs: preRuntimeGate.candidateRefs,
        blocking: preRuntimeGate.blocking
      });

      await this.auditWriter.append({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        eventType: 'answer_generated',
        decision: answerDecision.status,
        evidenceRefIds: [],
        metadata: toJsonInput({
          answerDecisionId: answerDecision.answerDecisionId,
          clarificationQuestionId: clarificationQuestion.id,
          reason: preRuntimeGate.clarificationReason,
          candidateRefCount: preRuntimeGate.candidateRefs.length,
          groundingCheckId: answerDecision.groundingCheckId
        })
      });
      await this.recordUnsupportedQuestion(input, planningResult, customerScope, session.id, userMessage.id);

      return this.sseEventBuilder.buildAnswerOnlyEvents({
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        answerDelta: answerDecision.answer.delta,
        finalData: {
          answerDecision: answerDecision.status,
          answer: answerDecision.answer.text,
          clarificationQuestionId: clarificationQuestion.id,
          evidenceRefs: [],
          ...(guidance.suggestions ? { suggestions: guidance.suggestions }
            : this.isUnrecognizedCapability(planningResult) ? await this.experienceSuggestions(input.hostIntegrationContext) : {})
        }
      });
    }

    if (planningResult.executionPlan.riskAssessment === RiskLevel.medium) {
      const actionDraft = await this.actionDraftService.createForMediumRisk({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        identityContext: input.identityContext,
        executionPlan: planningResult.executionPlan,
        pageContext: input.pageContext
      });
      const answerText = '這項操作需要你先確認，確認前系統不會執行任何變更。';

      await this.messageRepository.completeAssistantMessage({
        customerScope,
        messageId: assistantMessage.id,
        content: answerText,
        answerDecision: AnswerDecisionStatus.confirmation_required
      });

      await this.contextStateService.markWaitingConfirmation({
        customerScope,
        sessionId: session.id,
        pageContext: input.pageContext,
        planningResult,
        toolCallIds: [],
        evidenceRefIds: []
      });

      await this.auditWriter.append({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        eventType: 'answer_generated',
        decision: AnswerDecisionStatus.confirmation_required,
        metadata: toJsonInput({
          actionDraftId: actionDraft.actionDraftId,
          riskLevel: actionDraft.riskLevel,
          toolName: actionDraft.toolName,
          resource: actionDraft.resource,
          operation: actionDraft.operation,
          expiresAt: actionDraft.expiresAt,
          pageContext: toPageContextAuditMetadata(input.pageContext)
        })
      });

      return this.sseEventBuilder.buildConfirmationRequiredEvents({
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        actionDraftId: actionDraft.actionDraftId,
        riskLevel: actionDraft.riskLevel,
        preview: actionDraft.preview,
        expiresAt: actionDraft.expiresAt,
        answer: answerText
      });
    }

    if (
      planningResult.executionPlan.riskAssessment === RiskLevel.critical
    ) {
      const escalationRequest = await this.escalationRequestService.createForCriticalRisk({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        identityContext: input.identityContext,
        executionPlan: planningResult.executionPlan,
        pageContext: input.pageContext
      });
      const summary = toEscalationSummaryObject(escalationRequest.summary);
      const answerText = '這項重大風險操作需要升級由人工處理；升級完成前系統不會執行任何變更。';

      await this.messageRepository.completeAssistantMessage({
        customerScope,
        messageId: assistantMessage.id,
        content: answerText,
        answerDecision: AnswerDecisionStatus.escalation_required
      });

      await this.contextStateService.markWaitingEscalation({
        customerScope,
        sessionId: session.id,
        pageContext: input.pageContext,
        planningResult,
        toolCallIds: [],
        evidenceRefIds: [],
        pendingEscalationRequestId: escalationRequest.escalationRequestId
      });

      await this.auditWriter.append({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        eventType: 'answer_generated',
        decision: AnswerDecisionStatus.escalation_required,
        metadata: toJsonInput({
          escalationRequestId: escalationRequest.escalationRequestId,
          riskLevel: planningResult.executionPlan.riskAssessment,
          reasonCode: summary.reasonCode,
          actionSummary: summary.actionSummary,
          pageContext: toPageContextAuditMetadata(input.pageContext)
        })
      });

      return this.sseEventBuilder.buildEscalationRequiredEvents({
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        escalationRequestId: escalationRequest.escalationRequestId,
        riskLevel: escalationRequest.summary && typeof escalationRequest.summary === 'object' && !Array.isArray(escalationRequest.summary)
          ? (summary.riskLevel as RiskLevel)
          : planningResult.executionPlan.riskAssessment,
        reasonCode: typeof summary.reasonCode === 'string' ? summary.reasonCode : 'policy_required',
        reasonSummary: typeof summary.reasonSummary === 'string' ? summary.reasonSummary : 'Critical-risk action requires manual escalation.',
        actionSummary: summary.actionSummary,
        expiresAt: typeof summary.expiresAt === 'string' ? summary.expiresAt : null,
        answer: answerText
      });
    }

    if (
      planningResult.executionPlan.riskAssessment === RiskLevel.high
    ) {
      const approvalRequest = await this.approvalRequestService.createForHighRisk({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        identityContext: input.identityContext,
        executionPlan: planningResult.executionPlan,
        pageContext: input.pageContext
      });
      const answerText = '這項高風險操作需要核准後才可繼續；核准前系統不會執行任何變更。';

      await this.messageRepository.completeAssistantMessage({
        customerScope,
        messageId: assistantMessage.id,
        content: answerText,
        answerDecision: AnswerDecisionStatus.approval_required
      });

      await this.contextStateService.markWaitingApproval({
        customerScope,
        sessionId: session.id,
        pageContext: input.pageContext,
        planningResult,
        toolCallIds: [],
        evidenceRefIds: [],
        pendingApprovalRequestId: approvalRequest.approvalRequestId
      });

      await this.auditWriter.append({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        eventType: 'answer_generated',
        decision: AnswerDecisionStatus.approval_required,
        metadata: toJsonInput({
          approvalRequestId: approvalRequest.approvalRequestId,
          riskLevel: approvalRequest.riskLevel,
          actionSummary: approvalRequest.actionSummary,
          expiresAt: approvalRequest.expiresAt,
          pageContext: toPageContextAuditMetadata(input.pageContext)
        })
      });

      return this.sseEventBuilder.buildApprovalRequiredEvents({
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        approvalRequestId: approvalRequest.approvalRequestId,
        riskLevel: approvalRequest.riskLevel,
        actionSummary: approvalRequest.actionSummary,
        expiresAt: approvalRequest.expiresAt,
        answer: answerText
      });
    }

    if (planningResult.groundedRetrievalPlan) {
      return this.completeGroundedRetrieval({ input, customerScope, sessionId: session.id, userMessageId: userMessage.id, assistantMessageId: assistantMessage.id, planningResult });
    }

    if (requiresDocumentChunkEvidence(planningResult.executionPlan.requiredEvidence)) {
      let retrievalResult;
      try {
        retrievalResult = await this.retrievalService.runDocumentRetrieval({
          requestId: input.requestId,
          sessionId: session.id,
          messageId: assistantMessage.id,
          identityContext: input.identityContext,
          customerScope,
          query: input.message,
          normalizedQuery: planningResult.queryUnderstanding.tokens.map((token) => token.normalizedValue).join(' '),
          limit: 2
        });
      } catch {
        return this.completeRetrievalFailure({
          customerScope,
          requestId: input.requestId,
          sessionId: session.id,
          messageId: assistantMessage.id,
          identityContext: input.identityContext,
          pageContext: input.pageContext,
          planningResult
        });
      }

      if (retrievalResult.selectedCandidates.length === 0) {
        const answerDecision = await this.answerDecisionService.recordSafeDecision({
          customerScope,
          requestId: input.requestId,
          messageId: assistantMessage.id,
          status: AnswerDecisionStatus.no_answer,
          noAnswerReason: NoAnswerReason.no_evidence,
          answer: {
            text: '目前沒有找到足夠的文件 evidence 可以回答這個問題。',
            delta: '目前沒有找到足夠的文件 evidence 可以回答'
          },
          metadata: toJsonInput({
            retrievalRunId: retrievalResult.retrievalRunId,
            provider: retrievalResult.provider,
            candidateCount: retrievalResult.candidates.length,
            noAnswerReason: NoAnswerReason.no_evidence
          })
        });

        const reviewItem = await this.reviewItemService.createFromAssistantOutcome({
          customerScope,
          requestId: input.requestId,
          sessionId: session.id,
          messageId: assistantMessage.id,
          identityContext: input.identityContext,
          answerDecisionId: answerDecision.answerDecisionId,
          answerDecision: answerDecision.status,
          noAnswerReason: NoAnswerReason.no_evidence,
          evidenceRefCount: 0
        });

        await this.messageRepository.completeAssistantMessage({
          customerScope,
          messageId: assistantMessage.id,
          content: answerDecision.answer.text,
          answerDecision: answerDecision.status
        });

        await this.contextStateService.updateAfterMessageFlow({
          customerScope,
          sessionId: session.id,
          pageContext: input.pageContext,
          planningResult,
          toolCallIds: [],
          evidenceRefIds: []
        });

        await this.auditWriter.append({
          customerScope,
          requestId: input.requestId,
          sessionId: session.id,
          messageId: assistantMessage.id,
          eventType: 'answer_generated',
          decision: answerDecision.status,
          evidenceRefIds: [],
          metadata: toJsonInput({
            retrievalRunId: retrievalResult.retrievalRunId,
            provider: retrievalResult.provider,
            candidateCount: retrievalResult.candidates.length,
            noAnswerReason: NoAnswerReason.no_evidence,
            reviewItemId: reviewItem.id,
            answerDecisionId: answerDecision.answerDecisionId,
            groundingCheckId: answerDecision.groundingCheckId
          })
        });

        return this.sseEventBuilder.buildAnswerOnlyEvents({
          requestId: input.requestId,
          sessionId: session.id,
          messageId: assistantMessage.id,
          answerDelta: answerDecision.answer.delta,
          finalData: {
            answerDecision: answerDecision.status,
            answer: answerDecision.answer.text,
            noAnswerReason: NoAnswerReason.no_evidence,
            evidenceRefs: []
          }
        });
      }

      const documentEvidenceRefs: AttachedEvidence<Record<string, unknown>>[] = [];
      for (const candidate of retrievalResult.selectedCandidates) {
        const documentId = stringFromMetadata(candidate.metadata.documentId);
        if (!candidate.chunkId || !documentId) {
          continue;
        }

        documentEvidenceRefs.push(
          await this.evidenceRefService.attachDocumentChunkEvidence({
            requestId: input.requestId,
            sessionId: session.id,
            messageId: assistantMessage.id,
            identityContext: input.identityContext,
            customerScope,
            retrievalRunId: retrievalResult.retrievalRunId,
            retrievalCandidateId: candidate.id,
            documentId,
            chunkId: candidate.chunkId,
          })
        );
      }

      await this.retrievalService.markSelectedEvidence({
        customerScope,
        retrievalRunId: retrievalResult.retrievalRunId,
        evidenceRefIds: documentEvidenceRefs.map((evidence) => evidence.id)
      });

      const answerDecision = await this.answerDecisionService.decide({
        customerScope,
        requestId: input.requestId,
        messageId: assistantMessage.id,
        executionPlan: planningResult.executionPlan,
        evidenceRefs: documentEvidenceRefs.map((evidence) => ({
          id: evidence.id,
          summary: evidence.summary
        }))
      });

      await this.messageRepository.completeAssistantMessage({
        customerScope,
        messageId: assistantMessage.id,
        content: answerDecision.answer.text,
        answerDecision: answerDecision.status
      });

      await this.contextStateService.updateAfterMessageFlow({
        customerScope,
        sessionId: session.id,
        pageContext: input.pageContext,
        planningResult,
        toolCallIds: [],
        evidenceRefIds: documentEvidenceRefs.map((evidence) => evidence.id)
      });

      await this.auditWriter.append({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        eventType: 'answer_generated',
        decision: answerDecision.status,
        evidenceRefIds: documentEvidenceRefs.map((evidence) => evidence.id),
        metadata: toJsonInput({
          retrievalRunId: retrievalResult.retrievalRunId,
          provider: retrievalResult.provider,
          selectedChunkIds: retrievalResult.selectedCandidates.map((candidate) => candidate.chunkId),
          selectedDocumentIds: retrievalResult.selectedCandidates.map((candidate) => stringFromMetadata(candidate.metadata.documentId)),
          evidenceRefIds: documentEvidenceRefs.map((evidence) => evidence.id),
          answerDecisionId: answerDecision.answerDecisionId,
          groundingCheckId: answerDecision.groundingCheckId
        })
      });

      return this.sseEventBuilder.buildAnswerOnlyEvents({
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        answerDelta: answerDecision.answer.delta,
        finalData: {
          answerDecision: answerDecision.status,
          answer: answerDecision.answer.text,
          evidenceRefs: documentEvidenceRefs.map((evidence) => evidence.id)
        }
      });
    }

    const runtimeResult = await this.readonlyRuntimeService.execute({
      customerScope,
      requestId: input.requestId,
      sessionId: session.id,
      sourceMessageId: userMessage.id,
      responseMessageId: assistantMessage.id,
      identityContext: input.identityContext,
      hostIntegrationContext: input.hostIntegrationContext,
      executionPlan: planningResult.executionPlan,
      pageContext: input.pageContext,
      transientConnectorContext: input.transientConnectorContext
    });

    if (runtimeResult.toolLifecycle !== 'completed') {
      const gateDecision = this.noAnswerGateService.evaluatePostRuntime({
        runtimeResult,
        evidenceRefCount: 0
      });
      const answerDecision = await this.answerDecisionService.recordSafeDecision({
        customerScope,
        requestId: input.requestId,
        messageId: assistantMessage.id,
        status: gateDecision?.kind === 'no_answer' ? gateDecision.status : AnswerDecisionStatus.no_answer,
        noAnswerReason: gateDecision?.kind === 'no_answer' ? gateDecision.noAnswerReason : undefined,
        answer: {
          text: gateDecision?.kind === 'no_answer' ? gateDecision.answer : '目前沒有足夠 evidence 可以回答這個問題。',
          delta: gateDecision?.kind === 'no_answer' ? gateDecision.delta : '目前沒有足夠 evidence 可以回答'
        },
        metadata: toJsonInput({
          toolName: runtimeResult.toolName,
          toolCallId: runtimeResult.toolCallId ?? null,
          toolLifecycle: runtimeResult.toolLifecycle,
          deniedReason: runtimeResult.deniedReason ?? null,
          errorCode: runtimeResult.connectorErrorCode ?? null,
          noAnswerReason: gateDecision?.kind === 'no_answer' ? gateDecision.noAnswerReason : null
        })
      });

      const reviewItem = gateDecision?.kind === 'no_answer'
        ? await this.reviewItemService.createFromAssistantOutcome({
            customerScope,
            requestId: input.requestId,
            sessionId: session.id,
            messageId: assistantMessage.id,
            identityContext: input.identityContext,
            answerDecisionId: answerDecision.answerDecisionId,
            answerDecision: answerDecision.status,
            noAnswerReason: gateDecision.noAnswerReason,
            toolName: runtimeResult.toolName,
            toolCallId: runtimeResult.toolCallId,
            evidenceRefCount: 0,
            permissionDeniedReason: gateDecision.permissionDeniedReason,
            toolFailureReason: gateDecision.toolFailureReason
          })
        : undefined;

      await this.messageRepository.completeAssistantMessage({
        customerScope,
        messageId: assistantMessage.id,
        content: answerDecision.answer.text,
        answerDecision: answerDecision.status
      });

      await this.contextStateService.updateAfterMessageFlow({
        customerScope,
        sessionId: session.id,
        pageContext: input.pageContext,
        planningResult,
        toolCallIds: runtimeResult.toolCallId ? [runtimeResult.toolCallId] : [],
        evidenceRefIds: []
      });

      await this.auditWriter.append({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        eventType: 'answer_generated',
        decision: answerDecision.status,
        toolCallId: runtimeResult.toolCallId,
        evidenceRefIds: [],
        metadata: toJsonInput({
          toolName: runtimeResult.toolName,
          deniedReason: runtimeResult.deniedReason,
          errorCode: runtimeResult.connectorErrorCode,
          noAnswerReason: gateDecision?.kind === 'no_answer' ? gateDecision.noAnswerReason : null,
          reviewItemId: reviewItem?.id ?? null,
          answerDecisionId: answerDecision.answerDecisionId,
          groundingCheckId: answerDecision.groundingCheckId
        })
      });

      return this.sseEventBuilder.buildMessageEvents({
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        toolCallId: runtimeResult.toolCallId ?? 'not-executed',
        toolName: runtimeResult.toolName,
        toolLifecycle: runtimeResult.toolLifecycle,
        deniedReason: runtimeResult.deniedReason,
        errorCode: runtimeResult.connectorErrorCode,
        evidenceRefIds: [],
        answerDelta: answerDecision.answer.delta,
        finalData: {
          answerDecision: answerDecision.status,
          answer: answerDecision.answer.text,
          noAnswerReason: gateDecision?.kind === 'no_answer' ? gateDecision.noAnswerReason : undefined,
          errorCode: runtimeResult.connectorErrorCode,
          evidenceRefs: []
        }
      });
    }

    const evidenceRef = runtimeResult.projectedResult && runtimeResult.toolCallId
      ? await this.evidenceRefService.attachStructuredRecordEvidence({
          requestId: input.requestId,
          sessionId: session.id,
          messageId: assistantMessage.id,
          toolCallId: runtimeResult.toolCallId,
          customerScope,
          projectedResult: runtimeResult.projectedResult
        })
      : undefined;

    const noEvidenceGate = this.noAnswerGateService.evaluatePostRuntime({
      runtimeResult,
      evidenceRefCount: evidenceRef ? 1 : 0
    });

    if (noEvidenceGate?.kind === 'no_answer') {
      const answerDecision = await this.answerDecisionService.recordSafeDecision({
        customerScope,
        requestId: input.requestId,
        messageId: assistantMessage.id,
        status: noEvidenceGate.status,
        noAnswerReason: noEvidenceGate.noAnswerReason,
        answer: {
          text: noEvidenceGate.answer,
          delta: noEvidenceGate.delta
        },
        metadata: toJsonInput({
          toolName: runtimeResult.toolName,
          toolCallId: runtimeResult.toolCallId ?? null,
          toolLifecycle: runtimeResult.toolLifecycle,
          noAnswerReason: noEvidenceGate.noAnswerReason
        })
      });

      const reviewItem = await this.reviewItemService.createFromAssistantOutcome({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        identityContext: input.identityContext,
        answerDecisionId: answerDecision.answerDecisionId,
        answerDecision: answerDecision.status,
        noAnswerReason: noEvidenceGate.noAnswerReason,
        toolName: runtimeResult.toolName,
        toolCallId: runtimeResult.toolCallId,
        evidenceRefCount: 0
      });

      await this.messageRepository.completeAssistantMessage({
        customerScope,
        messageId: assistantMessage.id,
        content: answerDecision.answer.text,
        answerDecision: answerDecision.status
      });

      await this.contextStateService.updateAfterMessageFlow({
        customerScope,
        sessionId: session.id,
        pageContext: input.pageContext,
        planningResult,
        toolCallIds: runtimeResult.toolCallId ? [runtimeResult.toolCallId] : [],
        evidenceRefIds: []
      });

      await this.auditWriter.append({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        toolCallId: runtimeResult.toolCallId,
        eventType: 'answer_generated',
        decision: answerDecision.status,
        evidenceRefIds: [],
        metadata: toJsonInput({
          toolName: runtimeResult.toolName,
          noAnswerReason: noEvidenceGate.noAnswerReason,
          reviewItemId: reviewItem.id,
          answerDecisionId: answerDecision.answerDecisionId,
          groundingCheckId: answerDecision.groundingCheckId
        })
      });

      return this.sseEventBuilder.buildMessageEvents({
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        toolCallId: runtimeResult.toolCallId ?? 'not-executed',
        toolName: runtimeResult.toolName,
        toolLifecycle: runtimeResult.toolLifecycle,
        evidenceRefIds: [],
        answerDelta: answerDecision.answer.delta,
        finalData: {
          answerDecision: answerDecision.status,
          answer: answerDecision.answer.text,
          noAnswerReason: noEvidenceGate.noAnswerReason,
          evidenceRefs: []
        }
      });
    }

    const conflict = this.evidenceConflictDetector.detect(evidenceRef ? toNormalizedEvidenceFacts(evidenceRef) : []);
    const conflictGate = this.noAnswerGateService.evaluateEvidenceConflict(conflict);

    if (conflictGate?.kind === 'no_answer') {
      const answerDecision = await this.answerDecisionService.recordSafeDecision({
        customerScope,
        requestId: input.requestId,
        messageId: assistantMessage.id,
        status: conflictGate.status,
        noAnswerReason: conflictGate.noAnswerReason,
        answer: {
          text: conflictGate.answer,
          delta: conflictGate.delta
        },
        metadata: toJsonInput({
          toolName: runtimeResult.toolName,
          toolCallId: runtimeResult.toolCallId ?? null,
          toolLifecycle: runtimeResult.toolLifecycle,
          noAnswerReason: conflictGate.noAnswerReason,
          conflictReason: conflictGate.conflictReason ?? null,
          conflictFieldPaths: conflictGate.conflictFieldPaths ?? [],
          evidenceRefCount: conflict.evidenceRefCount,
          evidenceRefIds: conflict.evidenceRefIds
        })
      });

      const reviewItem = await this.reviewItemService.createFromAssistantOutcome({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        identityContext: input.identityContext,
        answerDecisionId: answerDecision.answerDecisionId,
        answerDecision: answerDecision.status,
        noAnswerReason: conflictGate.noAnswerReason,
        toolName: runtimeResult.toolName,
        toolCallId: runtimeResult.toolCallId,
        evidenceRefCount: conflict.evidenceRefCount,
        conflictReason: conflictGate.conflictReason,
        conflictFieldPaths: conflictGate.conflictFieldPaths,
        evidenceRefIds: conflict.evidenceRefIds
      });

      await this.messageRepository.completeAssistantMessage({
        customerScope,
        messageId: assistantMessage.id,
        content: answerDecision.answer.text,
        answerDecision: answerDecision.status
      });

      await this.contextStateService.updateAfterMessageFlow({
        customerScope,
        sessionId: session.id,
        pageContext: input.pageContext,
        planningResult,
        toolCallIds: runtimeResult.toolCallId ? [runtimeResult.toolCallId] : [],
        evidenceRefIds: []
      });

      await this.auditWriter.append({
        customerScope,
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        toolCallId: runtimeResult.toolCallId,
        eventType: 'answer_generated',
        decision: answerDecision.status,
        evidenceRefIds: [],
        metadata: toJsonInput({
          toolName: runtimeResult.toolName,
          noAnswerReason: conflictGate.noAnswerReason,
          conflictReason: conflictGate.conflictReason ?? null,
          conflictFieldPaths: conflictGate.conflictFieldPaths ?? [],
          evidenceRefCount: conflict.evidenceRefCount,
          evidenceRefIds: conflict.evidenceRefIds,
          reviewItemId: reviewItem.id,
          answerDecisionId: answerDecision.answerDecisionId,
          groundingCheckId: answerDecision.groundingCheckId
        })
      });

      return this.sseEventBuilder.buildMessageEvents({
        requestId: input.requestId,
        sessionId: session.id,
        messageId: assistantMessage.id,
        toolCallId: runtimeResult.toolCallId ?? 'not-executed',
        toolName: runtimeResult.toolName,
        toolLifecycle: runtimeResult.toolLifecycle,
        evidenceRefIds: [],
        answerDelta: answerDecision.answer.delta,
        finalData: {
          answerDecision: answerDecision.status,
          answer: answerDecision.answer.text,
          noAnswerReason: conflictGate.noAnswerReason,
          evidenceRefs: []
        }
      });
    }

    const groundedAnswerInput = runtimeResult.projectedResult && runtimeResult.toolCallId && evidenceRef
      ? createGroundedAnswerInput({
          toolCallId: runtimeResult.toolCallId,
          projectedResult: runtimeResult.projectedResult,
          evidenceRefs: [evidenceRef]
        })
      : undefined;
    const answerDecision = await this.answerDecisionService.decideGrounded({
      customerScope,
      requestId: input.requestId,
      messageId: assistantMessage.id,
      executionPlan: planningResult.executionPlan,
      groundedAnswerInput
    });

    await this.messageRepository.completeAssistantMessage({
      customerScope,
      messageId: assistantMessage.id,
      content: answerDecision.answer.text,
      answerDecision: answerDecision.status
    });

    await this.contextStateService.updateAfterMessageFlow({
      customerScope,
      sessionId: session.id,
      pageContext: input.pageContext,
      planningResult,
      toolCallIds: runtimeResult.toolCallId ? [runtimeResult.toolCallId] : [],
      evidenceRefIds: evidenceRef ? [evidenceRef.id] : []
    });

    await this.auditWriter.append({
      customerScope,
      requestId: input.requestId,
      sessionId: session.id,
      messageId: assistantMessage.id,
      toolCallId: runtimeResult.toolCallId,
      eventType: 'answer_generated',
      decision: answerDecision.status,
      evidenceRefIds: evidenceRef ? [evidenceRef.id] : [],
      metadata: toJsonInput({
        toolName: runtimeResult.toolName,
        answerDecisionId: answerDecision.answerDecisionId,
        groundingCheckId: answerDecision.groundingCheckId
      })
    });

    return this.sseEventBuilder.buildMessageEvents({
      requestId: input.requestId,
      sessionId: session.id,
      messageId: assistantMessage.id,
      toolCallId: runtimeResult.toolCallId ?? 'not-executed',
      toolName: runtimeResult.toolName,
      toolLifecycle: runtimeResult.toolLifecycle,
      evidenceRefIds: evidenceRef ? [evidenceRef.id] : [],
      answerDelta: answerDecision.answer.delta,
      finalData: {
        answerDecision: answerDecision.status,
        answer: answerDecision.answer.text,
        evidenceRefs: evidenceRef ? [evidenceRef.id] : []
      }
    });
  }

  private createClarificationBundle(question: string, messageId: string, planning: AssistantPlanningResult): GroundedContextBundleV1 | undefined {
    const plan = planning.groundedRetrievalPlan;
    if (!plan) return undefined;
    const results = plan.needs.map((need) => ({
      needId: need.id,
      status: 'CLARIFY' as const,
      evidenceRefIds: Object.freeze([] as string[]),
      reasonCode: need.kind === 'UNSUPPORTED' ? need.reasonCode : plan.reasonCode
    }));
    return this.groundedBundleService.assemble({
      currentRequest: { messageId, normalizedQuestion: question, ...(plan.resolvedFrame ? { resolvedFrame: plan.resolvedFrame } : {}) },
      boundedRecentTurns: planning.priorConversationContext?.exchanges ?? [], locale: 'zh-TW', mode: 'CLARIFY',
      requestedNeeds: plan.needs, needResults: results, evidence: [], citations: []
    });
  }

  private async completeGroundedRetrieval(args: {
    input: SendAssistantMessageInput;
    customerScope: ReturnType<typeof createCustomerScopeFromHostIntegrationContext>;
    sessionId: string;
    userMessageId: string;
    assistantMessageId: string;
    planningResult: AssistantPlanningResult;
  }): Promise<AssistantSseEventRecord[]> {
    const startedAt = Date.now();
    const { input, customerScope, sessionId, userMessageId, assistantMessageId, planningResult } = args;
    const plan = planningResult.groundedRetrievalPlan!;
    await this.groundedAudit.recordPlan({ customerScope, requestId: input.requestId, sessionId, messageId: assistantMessageId,
      plan, durationMs: Math.max(0, Date.now() - startedAt) });
    const freshToolSelected = plan.mode === 'TOOL' &&
      planningResult.queryUnderstanding.candidateTools.length > 0 &&
      !extractExplicitPriorEvidenceRecall(input.message);
    const prior = !freshToolSelected && (planningResult.priorConversationContext?.evidenceRefs.length ?? 0) > 0 ? await this.priorGroundedContext.resolve({
      plan, context: planningResult.priorConversationContext, customerScope, identityContext: input.identityContext,
      requestId: input.requestId, sessionId, sourceMessageId: userMessageId, responseMessageId: assistantMessageId
    }) : { complete: false, needResults: Object.freeze([]), evidence: Object.freeze([]), citations: Object.freeze([]) };
    await this.groundedAudit.recordReuse({ customerScope, requestId: input.requestId, sessionId, messageId: assistantMessageId,
      candidateCount: planningResult.priorConversationContext?.evidenceRefs.length ?? 0,
      eligibleCount: prior.evidence.length, complete: prior.complete });
    const coordinated = prior.complete ? prior : await this.groundedCoordinator.execute({
      plan,
      precovered: prior,
      documentInput: {
        requestId: input.requestId, sessionId, messageId: assistantMessageId, identityContext: input.identityContext,
        customerScope, resolvedFrame: plan.mode === 'RAG' ? plan.resolvedFrame : undefined
      },
      toolInput: {
        requestId: input.requestId, sessionId, sourceMessageId: userMessageId, responseMessageId: assistantMessageId,
        identityContext: input.identityContext, customerScope, hostIntegrationContext: input.hostIntegrationContext,
        pageContext: input.pageContext, transientConnectorContext: input.transientConnectorContext,
        executionPlan: planningResult.executionPlan
      }
    });
    const mode = prior.complete ? 'CONTEXT_ONLY' as const : plan.mode;
    const bundle = this.groundedBundleService.assemble({
      currentRequest: { messageId: userMessageId, normalizedQuestion: input.message, ...(plan.resolvedFrame ? { resolvedFrame: plan.resolvedFrame } : {}) },
      boundedRecentTurns: planningResult.priorConversationContext?.exchanges ?? [], locale: 'zh-TW', mode,
      requestedNeeds: plan.needs, needResults: coordinated.needResults, evidence: coordinated.evidence, citations: coordinated.citations
    });
    for (const result of coordinated.needResults) {
      const need = plan.needs.find((candidate) => candidate.id === result.needId);
      await this.groundedAudit.recordLane({ customerScope, requestId: input.requestId, sessionId, messageId: assistantMessageId,
        result, kind: need?.kind ?? 'UNSUPPORTED' });
    }
    await this.groundedAudit.recordCoverage({ customerScope, requestId: input.requestId, sessionId, messageId: assistantMessageId,
      coverage: bundle.retrieval.coverage, results: coordinated.needResults });
    const documentRetrievalFailed = plan.needs.length === 1 && plan.needs[0]?.kind === 'DOCUMENT' &&
      coordinated.evidence.length === 0 && coordinated.needResults.length === 1 &&
      coordinated.needResults[0]?.status === 'FAILED' && coordinated.needResults[0]?.reasonCode === 'DOCUMENT_RETRIEVAL_FAILED';
    if (documentRetrievalFailed) {
      await this.groundedAudit.recordBundle({ customerScope, requestId: input.requestId, sessionId, messageId: assistantMessageId,
        bundle, durationMs: Math.max(0, Date.now() - startedAt) });
      return this.completeRetrievalFailure({ customerScope, requestId: input.requestId, sessionId,
        messageId: assistantMessageId, identityContext: input.identityContext, pageContext: input.pageContext,
        planningResult, groundedContextBundle: bundle });
    }
    const toolExecution = 'toolExecution' in coordinated ? coordinated.toolExecution : undefined;
    const evidenceIds = bundle.evidence.map((evidence) => evidence.evidenceRefId);
    const toolFacts = bundle.evidence.flatMap((evidence) => evidence.kind === 'TOOL'
      ? toNormalizedGroundedToolFacts(evidence) : []);
    const conflict = this.evidenceConflictDetector.detect(toolFacts);
    const conflictGate = this.noAnswerGateService.evaluateEvidenceConflict(conflict);
    const failedToolOnly = evidenceIds.length === 0 && (toolExecution?.toolLifecycle === 'failed' || toolExecution?.toolLifecycle === 'blocked');
    const generationEligibility = this.generationEligibility.evaluate({
      bundle,
      executionDecision: planningResult.decision,
      riskLevel: planningResult.executionPlan.riskAssessment,
      safeGate: conflictGate,
      groundingValid: !conflictGate,
      priorEvidenceRevalidated: mode !== 'CONTEXT_ONLY' || prior.complete
    });
    if (generationEligibility.kind === 'ELIGIBLE' && !failedToolOnly) {
      if (!planningResult.priorConversationContext) throw new Error('GENERATION_CONTEXT_INVALID');
      const generationContext = this.generationContextProjector.project({
        scope: { ...customerScope, sessionId },
        context: planningResult.priorConversationContext,
        bundle,
        priorGroundedContext: prior
      });
      const prompt = this.generationPrompt.build(generationContext, {
        requestId: input.requestId, sessionId, messageId: assistantMessageId
      });
      await this.groundedAudit.recordBundle({ customerScope, requestId: input.requestId, sessionId,
        messageId: assistantMessageId, bundle, durationMs: Math.max(0, Date.now() - startedAt) });
      let providerMetadata: LlmProviderMetadata = { provider: 'unknown', model: 'unknown', fallbackUsed: false };
      let failureReason: 'PROVIDER_ERROR' | 'INVALID_OUTPUT' | 'CORE_PERSISTENCE_FAILED' = 'PROVIDER_ERROR';
      const streamedEvents: AssistantSseEventRecord[] = [];
      const emit = async (event: AssistantSseEventRecord) => {
        if (input.abortSignal?.aborted) throw new Error('LLM_STREAM_ABORTED');
        if (input.eventSink) await input.eventSink(event);
        else streamedEvents.push(event);
      };
      const makeEvent = <T>(eventType: 'answer_delta' | 'final', sequence: number, data: T): AssistantSseEventRecord<T> => {
        const payload = createSseEvent({ requestId: input.requestId, sessionId, messageId: assistantMessageId, eventType, sequence, data });
        return { event: eventType, payload };
      };
      const prelude = toolExecution?.toolLifecycle && toolExecution.toolName
        ? this.sseEventBuilder.buildMessageEvents({ requestId: input.requestId, sessionId, messageId: assistantMessageId,
          toolCallId: toolExecution.toolCallId ?? 'not-executed', toolName: toolExecution.toolName,
          toolLifecycle: toolExecution.toolLifecycle, deniedReason: toolExecution.deniedReason, errorCode: toolExecution.errorCode,
          evidenceRefIds: toolExecution.toolLifecycle === 'completed' ? evidenceIds.filter((id) =>
            coordinated.evidence.some((evidence) => evidence.kind === 'TOOL' && evidence.evidenceRefId === id)) : [],
          answerDelta: '', finalData: { answerDecision: AnswerDecisionStatus.answered, answer: '', evidenceRefs: [] }
        }).slice(0, -2) : [];
      let sequence = prelude.length;
      let committed = false;
      try {
        for (const event of prelude) await emit(event);
        let accumulated = '';
        let completed = false;
        const citationStream = this.groundedAnswerFinalizer.createStream(generationContext);
        // Feature 019 D1/D3: with Tool evidence, the opening streams sentence by sentence after its numbers are checked,
        // then the server's data block follows. Without Tool evidence the composer passes the stream through.
        const composer = new ToolAnswerComposer(generationContext);
        for await (const event of this.llmExecution.streamAnswer(prompt, {
          identityContext: input.identityContext, sessionId, messageId: assistantMessageId
        }, { signal: input.abortSignal ?? new AbortController().signal })) {
          if (event.type === 'text_delta') {
            accumulated += event.text;
            const delta = composer.push(citationStream.push(event.text));
            if (delta) await emit(makeEvent('answer_delta', ++sequence, { delta }));
          } else {
            providerMetadata = event.metadata;
            completed = true;
          }
        }
        if (!completed) throw new Error('LLM_STREAM_INCOMPLETE');
        failureReason = 'INVALID_OUTPUT';
        const checked = this.groundedAnswerFinalizer.finalize({ content: accumulated, finishReason: 'stop', metadata: providerMetadata }, generationContext);
        const rendered = citationStream.finish();
        if (rendered.text !== checked) throw new Error('GENERATION_OUTPUT_INVALID');
        const composed = composer.finish(rendered);
        const text = composed.text;
        if (composed.tail) await emit(makeEvent('answer_delta', ++sequence, { delta: composed.tail }));
        if (composed.outcome !== 'MODEL') {
          // Counts only: neither the model's sentence nor the data is recorded.
          await this.auditWriter.append({ customerScope, requestId: input.requestId, sessionId, messageId: assistantMessageId,
            eventType: 'grounded_answer_lead_replaced',
            metadata: toJsonInput({ reason: composed.outcome, numbers: composed.numbers, unsupportedNumbers: composed.unsupported }) });
        }
        failureReason = 'CORE_PERSISTENCE_FAILED';
        const answerDecision = await this.answerDecisionService.completeGeneratedAnswer({
          customerScope, requestId: input.requestId, sessionId, messageId: assistantMessageId, text,
          evidenceRefIds: generationEligibility.evidenceRefIds, retrievalMode: mode,
          coverage: generationEligibility.coverage, groundedContextBundle: bundle, abortSignal: input.abortSignal
        });
        committed = true;
        await this.llmExecution.recordGroundedGenerationTerminal({ requestId: input.requestId,
          identityContext: input.identityContext, sessionId, messageId: assistantMessageId,
          metadata: providerMetadata, outcome: 'COMPLETED', durationMs: Math.max(0, Date.now() - startedAt) });
        await this.contextStateService.updateAfterMessageFlow({ customerScope, sessionId, pageContext: input.pageContext,
          planningResult, toolCallIds: toolExecution?.toolCallId ? [toolExecution.toolCallId] : [], evidenceRefIds: evidenceIds });
        const finalData = { answerDecision: answerDecision.status, answer: text, evidenceRefs: evidenceIds,
          ...await this.followUpSuggestions(input, planningResult, answerDecision.status, toolExecution?.toolLifecycle) };
        await emit(makeEvent('final', ++sequence, finalData));
        return streamedEvents;
      } catch (error) {
        if (!committed) await this.llmExecution.recordGroundedGenerationTerminal({ requestId: input.requestId,
          identityContext: input.identityContext, sessionId, messageId: assistantMessageId,
          metadata: providerMetadata,
          outcome: input.abortSignal?.aborted ? 'CANCELLED' : error instanceof Error && error.message === 'LLM_STREAM_DEADLINE' ? 'TIMEOUT' : 'FAILED',
          reasonCode: input.abortSignal?.aborted ? 'CANCELLED' : error instanceof Error && error.message === 'LLM_STREAM_DEADLINE' ? 'PROVIDER_TIMEOUT' : failureReason,
          durationMs: Math.max(0, Date.now() - startedAt) });
        throw new Error('GROUNDED_GENERATION_FAILED');
      }
    }
    const answerDecision = conflictGate?.kind === 'no_answer'
      ? await this.answerDecisionService.recordSafeDecision({
          customerScope, requestId: input.requestId, messageId: assistantMessageId,
          status: conflictGate.status, noAnswerReason: conflictGate.noAnswerReason,
          answer: { text: conflictGate.answer, delta: conflictGate.delta },
          metadata: toJsonInput({ ...toSafeBundleMetadata(bundle), conflictReason: conflictGate.conflictReason,
            conflictFieldPaths: conflictGate.conflictFieldPaths ?? [], evidenceRefIds: conflict.evidenceRefIds }),
          grounding: { covered: false, evidenceRefIds: conflict.evidenceRefIds,
            checkedClaimCount: toolFacts.length, unsupportedClaimCount: conflict.conflictFieldPaths.length }
        })
      : failedToolOnly
      ? await this.answerDecisionService.recordSafeDecision({
          customerScope, requestId: input.requestId, messageId: assistantMessageId,
          status: toolExecution?.toolLifecycle === 'blocked' ? AnswerDecisionStatus.permission_denied : AnswerDecisionStatus.no_answer,
          noAnswerReason: toolExecution?.toolLifecycle === 'blocked' ? NoAnswerReason.permission_denied : NoAnswerReason.tool_failure,
          answer: toolExecution?.toolLifecycle === 'blocked'
            ? { text: '目前權限不足，無法取得足夠 evidence 來回答這個問題。', delta: '目前權限不足，無法取得足夠 evidence' }
            : toolFailureAnswer(toolExecution?.errorCode),
          metadata: toJsonInput({ ...toSafeBundleMetadata(bundle), ...(toolExecution?.errorCode ? { errorCode: toolExecution.errorCode } : {}) }),
          grounding: { covered: false, evidenceRefIds: [] }
        })
      : toolExecution?.groundedAnswerInput && bundle.evidence.every((evidence) => evidence.kind === 'TOOL')
      ? await this.answerDecisionService.decideGrounded({
          customerScope, requestId: input.requestId, messageId: assistantMessageId, executionPlan: planningResult.executionPlan,
          groundedAnswerInput: toolExecution.groundedAnswerInput, groundedContextBundle: bundle,
          followUpResolution: planningResult.queryUnderstanding.followUpResolution, retrievalMode: bundle.retrieval.mode
        })
      : await this.answerDecisionService.decide({
          customerScope, requestId: input.requestId, messageId: assistantMessageId, executionPlan: planningResult.executionPlan,
          evidenceRefs: bundle.evidence.map((evidence) => ({ id: evidence.evidenceRefId, summary: evidence.kind === 'DOCUMENT'
            ? { documentTitle: evidence.title, snippet: evidence.content }
            : { ...evidence.projectedFacts } })),
          groundedContextBundle: bundle,
          followUpResolution: planningResult.queryUnderstanding.followUpResolution,
          retrievalMode: bundle.retrieval.mode
        });
    const outcomeReason = conflictGate?.kind === 'no_answer' ? conflictGate.noAnswerReason
      : failedToolOnly ? (toolExecution?.toolLifecycle === 'blocked' ? NoAnswerReason.permission_denied : NoAnswerReason.tool_failure)
      : answerDecision.status === AnswerDecisionStatus.no_answer ? NoAnswerReason.no_evidence : undefined;
    const reviewItem = outcomeReason ? await this.reviewItemService.createFromAssistantOutcome({
      customerScope, requestId: input.requestId, sessionId, messageId: assistantMessageId, identityContext: input.identityContext,
      answerDecisionId: answerDecision.answerDecisionId, answerDecision: answerDecision.status, noAnswerReason: outcomeReason,
      toolName: toolExecution?.toolName, toolCallId: toolExecution?.toolCallId,
      evidenceRefCount: conflictGate?.kind === 'no_answer' ? conflict.evidenceRefCount : 0,
      permissionDeniedReason: toolExecution?.deniedReason,
      toolFailureReason: outcomeReason === NoAnswerReason.tool_failure ? toolExecution?.errorCode ?? 'TOOL_EXECUTION_FAILED' : undefined,
      conflictReason: conflictGate?.kind === 'no_answer' ? conflictGate.conflictReason : undefined,
      conflictFieldPaths: conflictGate?.kind === 'no_answer' ? conflictGate.conflictFieldPaths : undefined,
      evidenceRefIds: conflictGate?.kind === 'no_answer' ? conflict.evidenceRefIds : undefined
    }) : undefined;
    await this.messageRepository.completeAssistantMessage({ customerScope, messageId: assistantMessageId, content: answerDecision.answer.text, answerDecision: answerDecision.status });
    await this.contextStateService.updateAfterMessageFlow({ customerScope, sessionId, pageContext: input.pageContext, planningResult,
      toolCallIds: toolExecution?.toolCallId ? [toolExecution.toolCallId] : [], evidenceRefIds: evidenceIds });
    await this.groundedAudit.recordBundle({ customerScope, requestId: input.requestId, sessionId, messageId: assistantMessageId,
      bundle, durationMs: Math.max(0, Date.now() - startedAt) });
    await this.auditWriter.append({ customerScope, requestId: input.requestId, sessionId, messageId: assistantMessageId,
      toolCallId: toolExecution?.toolCallId, eventType: 'answer_generated', decision: answerDecision.status,
      evidenceRefIds: [], metadata: toJsonInput({ answerDecisionId: answerDecision.answerDecisionId,
        groundingCheckId: answerDecision.groundingCheckId, noAnswerReason: outcomeReason ?? null,
        reviewItemId: reviewItem?.id ?? null,
        ...(conflictGate?.kind === 'no_answer' ? { conflictReason: conflictGate.conflictReason,
          conflictFieldPaths: conflictGate.conflictFieldPaths ?? [], evidenceRefCount: conflict.evidenceRefCount,
          evidenceRefIds: conflict.evidenceRefIds } : { evidenceRefIds: evidenceIds }) }) });
    const finalNoAnswerReason = outcomeReason;
    const releasedEvidenceIds = conflictGate?.kind === 'no_answer' ? [] : evidenceIds;
    const finalData = { answerDecision: answerDecision.status, answer: answerDecision.answer.text,
      ...(finalNoAnswerReason ? { noAnswerReason: finalNoAnswerReason } : {}),
      ...(toolExecution?.errorCode ? { errorCode: toolExecution.errorCode } : {}), evidenceRefs: releasedEvidenceIds,
      ...(conflictGate?.kind === 'no_answer' ? {}
        : await this.followUpSuggestions(input, planningResult, answerDecision.status, toolExecution?.toolLifecycle)) };
    if (toolExecution?.toolLifecycle && toolExecution.toolName) {
      return this.sseEventBuilder.buildMessageEvents({ requestId: input.requestId, sessionId, messageId: assistantMessageId,
        toolCallId: toolExecution.toolCallId ?? 'not-executed', toolName: toolExecution.toolName,
        toolLifecycle: toolExecution.toolLifecycle, deniedReason: toolExecution.deniedReason, errorCode: toolExecution.errorCode,
        evidenceRefIds: toolExecution.toolLifecycle === 'completed' ? releasedEvidenceIds.filter((id) => coordinated.evidence.some((evidence) => evidence.kind === 'TOOL' && evidence.evidenceRefId === id)) : [],
        answerDelta: answerDecision.answer.delta, finalData });
    }
    return this.sseEventBuilder.buildAnswerOnlyEvents({ requestId: input.requestId, sessionId, messageId: assistantMessageId,
      answerDelta: answerDecision.answer.delta, finalData });
  }

  createErrorEvent(input: { requestId: string; sessionId: string; code: string; message: string }) {
    return this.sseEventBuilder.buildErrorEvent(input);
  }

  private assertResponseMessageOwnership(
    message: { customerId: string; sessionId: string; role: AssistantMessageRole },
    customerId: string,
    sessionId: string
  ): void {
    if (
      message.customerId !== customerId ||
      message.sessionId !== sessionId ||
      message.role !== AssistantMessageRole.assistant
    ) {
      throw new NotFoundException({
        error: 'NOT_FOUND',
        message: 'Assistant runtime context not found.'
      });
    }
  }

  private async completeRetrievalFailure(input: {
    customerScope: ReturnType<typeof createCustomerScopeFromHostIntegrationContext>;
    requestId: string;
    sessionId: string;
    messageId: string;
    identityContext: SendAssistantMessageInput['identityContext'];
    pageContext: SendAssistantMessageInput['pageContext'];
    planningResult: AssistantPlanningResult;
    groundedContextBundle?: GroundedContextBundleV1;
  }): Promise<AssistantSseEventRecord[]> {
    const retrievalFailureReason = 'retrieval_unavailable';
    const answerDecision = await this.answerDecisionService.recordSafeDecision({
      customerScope: input.customerScope,
      requestId: input.requestId,
      messageId: input.messageId,
      status: AnswerDecisionStatus.no_answer,
      noAnswerReason: NoAnswerReason.tool_failure,
      answer: {
        text: '目前無法取得文件 evidence，請稍後再試。',
        delta: '目前無法取得文件 evidence'
      },
      metadata: toJsonInput({
        ...(input.groundedContextBundle ? toSafeBundleMetadata(input.groundedContextBundle) : {}),
        retrievalFailureReason,
        noAnswerReason: NoAnswerReason.tool_failure
      }),
      grounding: {
        covered: false,
        evidenceRefIds: [],
        metadata: toJsonInput({
          ...(input.groundedContextBundle ? toSafeBundleMetadata(input.groundedContextBundle) : {}),
          retrievalFailureReason
        })
      }
    });

    const reviewItem = await this.reviewItemService.createFromAssistantOutcome({
      customerScope: input.customerScope,
      requestId: input.requestId,
      sessionId: input.sessionId,
      messageId: input.messageId,
      identityContext: input.identityContext,
      answerDecisionId: answerDecision.answerDecisionId,
      answerDecision: answerDecision.status,
      noAnswerReason: NoAnswerReason.tool_failure,
      evidenceRefCount: 0,
      toolFailureReason: retrievalFailureReason
    });

    await this.messageRepository.completeAssistantMessage({
      customerScope: input.customerScope,
      messageId: input.messageId,
      content: answerDecision.answer.text,
      answerDecision: answerDecision.status
    });

    await this.contextStateService.updateAfterMessageFlow({
      customerScope: input.customerScope,
      sessionId: input.sessionId,
      pageContext: input.pageContext,
      planningResult: input.planningResult,
      toolCallIds: [],
      evidenceRefIds: []
    });

    await this.auditWriter.append({
      customerScope: input.customerScope,
      requestId: input.requestId,
      sessionId: input.sessionId,
      messageId: input.messageId,
      eventType: 'answer_generated',
      decision: answerDecision.status,
      evidenceRefIds: [],
      metadata: toJsonInput({
        ...(input.groundedContextBundle ? toSafeBundleMetadata(input.groundedContextBundle) : {}),
        retrievalFailureReason,
        noAnswerReason: NoAnswerReason.tool_failure,
        reviewItemId: reviewItem.id,
        answerDecisionId: answerDecision.answerDecisionId,
        groundingCheckId: answerDecision.groundingCheckId
      })
    });

    return this.sseEventBuilder.buildAnswerOnlyEvents({
      requestId: input.requestId,
      sessionId: input.sessionId,
      messageId: input.messageId,
      answerDelta: answerDecision.answer.delta,
      finalData: {
        answerDecision: answerDecision.status,
        answer: answerDecision.answer.text,
        noAnswerReason: NoAnswerReason.tool_failure,
        evidenceRefs: []
      }
    });
  }
}

function toJsonInput<T>(value: T): Prisma.InputJsonValue {
  return value as unknown as Prisma.InputJsonValue;
}

function toEscalationSummaryObject(value: Prisma.JsonValue): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  return value as Record<string, unknown>;
}

function shouldApplyPreRuntimeClarificationGate(
  riskAssessment: RiskLevel,
  pageContext: SendAssistantMessageInput['pageContext'],
  reason: string
) {
  if (riskAssessment === RiskLevel.low) {
    return true;
  }

  if (!['missing_page_context', 'multiple_candidates', 'ambiguous_reference', 'entity_conflict'].includes(reason)) {
    return false;
  }

  if (!pageContext?.entityId) {
    return true;
  }

  return (pageContext.selectedRows?.length ?? 0) > 1;
}

function toNormalizedEvidenceFacts(evidence: {
  id: string;
  sourceType: string;
  entityType?: string;
  entityId?: string;
  summary: Record<string, unknown>;
}): NormalizedEvidenceFact[] {
  if (!evidence.entityType || !evidence.entityId) {
    return [];
  }

  return Object.entries(evidence.summary).flatMap(([fieldPath, value]) => {
    return conflictComparableValues(value).map((item) => ({
      evidenceRefId: evidence.id,
      sourceType: 'structured_record' as const,
      entityType: evidence.entityType as string,
      entityId: evidence.entityId as string,
      fieldPath,
      normalizedValue: normalizeEvidenceValue(item)
    }));
  });
}

function toNormalizedGroundedToolFacts(evidence: import('../grounding/grounded-context-bundle.types').GroundedToolEvidence): NormalizedEvidenceFact[] {
  const entityId = ['orderId', 'itemSku', 'sku', 'workOrderId', 'partnerId']
    .map((field) => evidence.projectedFacts[field]).find((value) => typeof value === 'string') ?? evidence.toolCallId;
  return Object.entries(evidence.projectedFacts).flatMap(([fieldPath, value]) => conflictComparableValues(value).map((item) => ({
      evidenceRefId: evidence.evidenceRefId, sourceType: 'structured_record' as const,
      entityType: evidence.canonicalToolKey, entityId: String(entityId), fieldPath,
      normalizedValue: normalizeEvidenceValue(item)
    })));
}

function conflictComparableValues(value: unknown): readonly unknown[] {
  // Existing scalar-array conflict checks stay intact. Structured rows form one ordered field value.
  return Array.isArray(value) && value.every((item) => item === null || typeof item !== 'object')
    ? value : [value];
}

function normalizeEvidenceValue(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value).trim().toLowerCase();
  }

  return JSON.stringify(value);
}

function requiresDocumentChunkEvidence(requiredEvidence: Prisma.JsonValue): boolean {
  return Array.isArray(requiredEvidence) && requiredEvidence.includes('document_chunk');
}

function stringFromMetadata(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
