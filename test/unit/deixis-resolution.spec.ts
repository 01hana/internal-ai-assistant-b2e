import { RuleBasedQueryUnderstandingPipeline } from '../../src/query-understanding/rule-based-query-understanding.pipeline';
import { DefaultTokenizerAdapter } from '../../src/query-understanding/default-tokenizer.adapter';
import { createCapabilityResolutionFixtureService } from '../support/tool-discovery.fixture';

const hostIntegrationContext = {
  requestId: 'req-deixis-001',
  customerId: 'customer-a',
  integrationId: 'integration-erp',
  organizationId: 'org-001',
  actorId: 'actor-001',
  roles: ['planner'] as const,
  permissionScopes: ['orders:read'] as const,
  hostApp: 'erp'
};

describe('deixis resolution', () => {
  let service: RuleBasedQueryUnderstandingPipeline;
  beforeAll(async () => {
    service = new RuleBasedQueryUnderstandingPipeline(new DefaultTokenizerAdapter(), await createCapabilityResolutionFixtureService());
  });

  it('resolves pronoun-like references from PageContext entityType/entityId', async () => {
    const result = await service.understand({
      requestId: 'req-deixis-001',
      sessionId: 'session-001',
      messageId: 'message-001',
      text: '這筆目前狀態？',
      hostIntegrationContext,
      pageContext: {
        module: 'orders',
        entityType: 'order',
        entityId: 'SO-10001'
      }
    });

    expect(result.resolvedReferences).toEqual([
      expect.objectContaining({
        source: 'page_context',
        entityType: 'order',
        entityId: 'SO-10001',
        needsClarification: false
      })
    ]);
    expect(result.clarificationNeeds).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ reason: 'missing_page_context' })])
    );
  });

  it('does not guess when PageContext misses entityId', async () => {
    const result = await service.understand({
      requestId: 'req-deixis-002',
      sessionId: 'session-001',
      messageId: 'message-002',
      text: '這張訂單目前狀態？',
      hostIntegrationContext,
      pageContext: {
        module: 'orders',
        entityType: 'order'
      }
    });

    expect(result.resolvedReferences).toEqual([
      expect.objectContaining({
        source: 'page_context',
        entityType: 'order',
        needsClarification: true,
        reason: 'missing_entity_id'
      })
    ]);
    expect(result.clarificationNeeds).toEqual(
      expect.arrayContaining([expect.objectContaining({ reason: 'missing_page_context', blocking: true })])
    );
  });

  it('requires clarification when selectedRows contains multiple candidates', async () => {
    const result = await service.understand({
      requestId: 'req-deixis-003',
      sessionId: 'session-001',
      messageId: 'message-003',
      text: '剛剛選取的訂單狀態？',
      hostIntegrationContext,
      pageContext: {
        module: 'orders',
        entityType: 'order',
        selectedRows: [{ id: 'SO-10001' }, { id: 'SO-10002' }]
      }
    });

    expect(result.clarificationNeeds).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          reason: 'multiple_candidates',
          candidateRefs: expect.arrayContaining([
            expect.objectContaining({ entityId: 'SO-10001' }),
            expect.objectContaining({ entityId: 'SO-10002' })
          ]),
          blocking: true
        })
      ])
    );
  });

  it('prefers PageContext over AssistantContextState when both are present', async () => {
    const result = await service.understand({
      requestId: 'req-deixis-004',
      sessionId: 'session-001',
      messageId: 'message-004',
      text: '目前這筆狀態？',
      hostIntegrationContext,
      pageContext: {
        entityType: 'order',
        entityId: 'SO-PAGE-001'
      },
      assistantContextState: {
        currentEntityType: 'order',
        currentEntityId: 'SO-CONTEXT-001'
      }
    });

    expect(result.resolvedReferences[0]).toEqual(
      expect.objectContaining({
        source: 'page_context',
        entityId: 'SO-PAGE-001'
      })
    );
  });

  it('falls back to AssistantContextState when PageContext is insufficient', async () => {
    const result = await service.understand({
      requestId: 'req-deixis-005',
      sessionId: 'session-001',
      messageId: 'message-005',
      text: '目前這筆狀態？',
      hostIntegrationContext,
      assistantContextState: {
        currentEntityType: 'order',
        currentEntityId: 'SO-CONTEXT-001'
      }
    });

    expect(result.resolvedReferences).toEqual([
      expect.objectContaining({
        source: 'context_state',
        entityType: 'order',
        entityId: 'SO-CONTEXT-001',
        needsClarification: false
      })
    ]);
  });

  // Feature 018 B2: 「目前」 means "currently" unless there is a record to point at.
  it('reads 目前 as "currently" when nothing is selected, but still asks which record 這筆 means', async () => {
    const understand = (text: string) => service.understand({ requestId: 'req-deixis-006', sessionId: 'session-001',
      messageId: 'message-006', text, hostIntegrationContext });
    expect((await understand('目前有哪些急單？')).resolvedReferences).toEqual([]);
    expect((await understand('這筆目前狀態？')).resolvedReferences).toEqual([
      expect.objectContaining({ needsClarification: true, reason: 'missing_page_context' })]);
    expect((await understand('R-1001 這張單現在到哪一步？')).resolvedReferences).toEqual([]);
    expect((await understand('這筆 20261201 的狀態？')).resolvedReferences).toEqual([]);
  });
});
