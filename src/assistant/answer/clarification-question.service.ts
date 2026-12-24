import { Injectable } from '@nestjs/common';
import { AuditWriterService } from '../../audit/audit-writer.service';
import { Prisma } from '../../generated/prisma/client';
import { ClarificationQuestionStatus } from '../../generated/prisma/enums';
import { RequestIdentityContext } from '../../identity/identity-context.types';
import { CustomerScope } from '../../identity/customer-scope.types';
import { PrismaService } from '../../prisma/prisma.service';
import type { CanonicalParameterValueV1 } from '../../capabilities/capability-pack.types';

/**
 * Feature 019 D4: one period the user may choose after a `PERIOD_UNSPECIFIED` clarification. The server stores the
 * whole query (capability and parameters) with the question; the client only sends the choice's ID back.
 */
export interface StoredPeriodChoiceV1 {
  readonly id: string;
  readonly label: string;
  readonly capabilityKey: string;
  readonly parameters: Readonly<Record<string, CanonicalParameterValueV1>>;
}

const PERIOD_CHOICE_PREFIX = 'period.';
const PERIOD_CHOICE_ID = /^period\.([a-z0-9][a-z0-9_-]{0,48})\.(\d{1,2})$/;

/** The ID of the index-th period choice offered by an assistant message (fits the choice ID pattern for cuid IDs). */
export function periodChoiceId(messageId: string, index: number): string {
  return `${PERIOD_CHOICE_PREFIX}${messageId}.${index}`;
}

export function isPeriodChoiceId(choiceId: string): boolean {
  return choiceId.startsWith(PERIOD_CHOICE_PREFIX);
}

export interface CreateClarificationQuestionInput {
  customerScope: CustomerScope;
  requestId: string;
  sessionId: string;
  messageId: string;
  identityContext: RequestIdentityContext;
  question: string;
  reason: string;
  candidateRefs: unknown[];
  blocking: boolean;
  confidence?: number;
  /** Feature 019 D4: the periods offered with the question. */
  periodChoices?: readonly StoredPeriodChoiceV1[];
}

@Injectable()
export class ClarificationQuestionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditWriter: AuditWriterService
  ) {}

  async create(input: CreateClarificationQuestionInput) {
    const question = await this.prisma.db.clarificationQuestion.create({
      data: {
        customerId: input.customerScope.customerId,
        requestId: input.requestId,
        messageId: input.messageId,
        question: input.question,
        reason: input.reason,
        status: ClarificationQuestionStatus.pending,
        metadata: toJsonInput({
          reason: input.reason,
          candidateRefs: input.candidateRefs,
          blocking: input.blocking,
          confidence: input.confidence ?? null,
          ...(input.periodChoices ? { periodChoices: input.periodChoices } : {})
        })
      }
    });

    await this.auditWriter.append({
      customerScope: input.customerScope,
      requestId: input.requestId,
      sessionId: input.sessionId,
      messageId: input.messageId,
      eventType: 'clarification_question_created',
      metadata: toJsonInput({
        clarificationQuestionId: question.id,
        reason: input.reason,
        candidateRefCount: input.candidateRefs.length,
        blocking: input.blocking
      })
    });

    return question;
  }

  /**
   * Feature 019 D4: the period choice with this ID, offered by an assistant message of this session and Customer;
   * undefined when the ID is malformed, belongs to another session, or names no stored choice.
   */
  async findPeriodChoice(customerScope: CustomerScope, sessionId: string, choiceId: string): Promise<StoredPeriodChoiceV1 | undefined> {
    const match = PERIOD_CHOICE_ID.exec(choiceId);
    if (!match) return undefined;
    const [, messageId, index] = match;
    const message = await this.prisma.db.assistantMessage.findFirst({
      where: { id: messageId, customerId: customerScope.customerId, sessionId }
    });
    if (!message) return undefined;
    const question = await this.prisma.db.clarificationQuestion.findFirst({
      where: { customerId: customerScope.customerId, messageId }
    });
    const metadata = question?.metadata as { periodChoices?: unknown } | null | undefined;
    const choices = Array.isArray(metadata?.periodChoices) ? metadata.periodChoices as StoredPeriodChoiceV1[] : [];
    const choice = choices[Number(index)];
    return choice && choice.id === choiceId ? choice : undefined;
  }
}

function toJsonInput<T>(value: T): Prisma.InputJsonValue {
  return value as unknown as Prisma.InputJsonValue;
}
