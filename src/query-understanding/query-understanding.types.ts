import type { CanonicalParameterValueV1 } from '../capabilities/capability-pack.types';
import type { QueryPeriodV1 } from '../capabilities/capability-pack.types';
import { Prisma } from '../generated/prisma/client';
import { RiskLevel } from '../generated/prisma/enums';
import type { RequestIdentityContext } from '../identity/identity-context.types';
import { HostIntegrationContext } from '../host-integration/host-integration.types';
import type { CapabilityResolutionResultV1 } from '../capabilities/capability-pack.types';
import type { PreCandidateQueryScopeApplicabilityV1 } from '../query-scope/query-scope.types';
import { NormalizedPageContext } from '../assistant/page-context/page-context.types';
import type { BoundedConversationContext } from '../assistant/conversation/conversation.types';
import type {
  CapabilityFollowUpFrameV1,
  CapabilityFollowUpResolutionDecisionV1,
  ConversationSemanticFrame,
  FollowUpResolutionDecision
} from '../assistant/conversation/conversation.types';

/**
 * Feature 013 Decision 4: a server-owned, human-verified choice resolved from the active experience
 * configuration. Only the server sets this; clients send a choice ID, never a capability or parameters.
 */
export type DeclaredChoiceV1 =
  | Readonly<{ kind: 'capability'; capabilityKey: string; parameters: Readonly<Record<string, CanonicalParameterValueV1>> }>
  | Readonly<{ kind: 'capability_overview' }>;

export interface QueryUnderstandingInput {
  identityContext?: RequestIdentityContext;
  declaredChoice?: DeclaredChoiceV1;
  requestId: string;
  sessionId: string;
  messageId: string;
  text: string;
  hostIntegrationContext: HostIntegrationContext;
  pageContext?: NormalizedPageContext;
  assistantContextState?: QueryUnderstandingContextStateSnapshot;
  priorConversationContext?: BoundedConversationContext;
  now?: Date;
  timezone?: string;
}

export interface QueryUnderstandingContextStateSnapshot {
  currentModule?: string | null;
  currentEntityType?: string | null;
  currentEntityId?: string | null;
  currentPage?: Prisma.JsonValue | null;
}

export interface QueryUnderstandingSentence {
  index: number;
  text: string;
}

export interface QueryUnderstandingToken {
  value: string;
  normalizedValue: string;
  sentenceIndex: number;
}

export interface QueryUnderstandingPhrase {
  value: string;
  normalizedValue: string;
  category: 'metric' | 'time' | 'resource' | 'intent' | 'unknown';
}

export interface QueryUnderstandingNormalizedTerm {
  originalTerm: string;
  normalizedTerm: string;
  category: 'resource' | 'entity' | 'operation' | 'metric' | 'time' | 'module' | 'unknown';
  confidence: number;
  reason: string;
}

export interface QueryUnderstandingTimeRange {
  label: string;
  start: string;
  end: string;
  timezone: string;
  source: string;
  confidence: number;
}

export interface QueryUnderstandingResolvedReference {
  source: 'page_context' | 'context_state' | 'user_text';
  entityType?: string;
  entityId?: string;
  confidence: number;
  needsClarification: boolean;
  reason: string;
}

export interface QueryUnderstandingEntityCandidate {
  type: 'orderId' | 'workOrderId' | 'itemSku' | 'customerId' | 'supplierId' | 'unknown';
  value: string;
  confidence: number;
}

export interface QueryUnderstandingSubTask {
  type: string;
  text: string;
}

export interface QueryUnderstandingClarificationNeed {
  reason: string;
  question: string;
  type?: string;
  candidateRefs?: unknown[];
  blocking?: boolean;
}

export interface QueryUnderstandingToolCandidate {
  readonly key: string;
  readonly version?: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly reason: string;
  /** Feature 019 D2: the calendar periods of the query with their dates, for the answer to state. */
  readonly periods?: readonly QueryPeriodV1[];
}

export interface QueryUnderstandingOutput {
  /** A controlled reply that makes no claim about customer business data. */
  conversationReply?: { kind: 'greeting' | 'assistant_help' | 'capability_discovery'; text: string };
  taskType: string;
  sentences: QueryUnderstandingSentence[];
  tokens: QueryUnderstandingToken[];
  phrases: QueryUnderstandingPhrase[];
  normalizedTerms: QueryUnderstandingNormalizedTerm[];
  timeRanges: QueryUnderstandingTimeRange[];
  resolvedReferences: QueryUnderstandingResolvedReference[];
  entityCandidates: QueryUnderstandingEntityCandidate[];
  subTasks: QueryUnderstandingSubTask[];
  candidateTools: QueryUnderstandingToolCandidate[];
  riskLevel: RiskLevel;
  confidence: number;
  clarificationNeeds: QueryUnderstandingClarificationNeed[];
  requiredEvidence: string[];
  readonly currentSemanticFrame?: ConversationSemanticFrame;
  readonly followUpResolution?: FollowUpResolutionDecision;
  readonly currentCapabilityFrame?: CapabilityFollowUpFrameV1;
  readonly capabilityFollowUpResolution?: CapabilityFollowUpResolutionDecisionV1;
  readonly capabilityResolution?: CapabilityResolutionResultV1;
  readonly preCandidateScopeApplicability?: PreCandidateQueryScopeApplicabilityV1;
}

export interface PersistedQueryUnderstandingResult {
  id: string;
  requestId: string;
  messageId: string;
  sentences: Prisma.JsonValue;
  tokens: Prisma.JsonValue;
  phrases: Prisma.JsonValue;
  normalizedTerms: Prisma.JsonValue;
  timeRanges: Prisma.JsonValue | null;
  resolvedReferences: Prisma.JsonValue | null;
  entityCandidates: Prisma.JsonValue;
  subTasks: Prisma.JsonValue | null;
  confidence: number;
  clarificationNeeds: Prisma.JsonValue | null;
  createdAt: Date;
}
