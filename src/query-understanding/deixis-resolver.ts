import { NormalizedPageContext } from '../assistant/page-context/page-context.types';
import {
  QueryUnderstandingContextStateSnapshot,
  QueryUnderstandingResolvedReference
} from './query-understanding.types';

export const DEIXIS_PATTERN = /(這筆|這張|目前|剛剛選取|剛才選取)/;
/**
 * Words that always point at a record. 「目前」 also means "currently" (「目前有哪些急單」): it points at a record only
 * when the page or the conversation has one, and never asks the user to select one (Feature 018 B2).
 */
const RECORD_DEIXIS_PATTERN = /(這筆|這張|剛剛選取|剛才選取)/;
/** A record number written in the question (「R-1001 這張單」): the words point at it, not at the page. */
const NAMED_RECORD_PATTERN = /(?<![A-Za-z0-9])(?:[A-Za-z][A-Za-z0-9._:-]*\d[A-Za-z0-9._:-]*|\d{4,})(?![A-Za-z0-9])/;

export function resolveDeixisReferences(
  text: string,
  pageContext: NormalizedPageContext | undefined,
  assistantContextState: QueryUnderstandingContextStateSnapshot | undefined
): QueryUnderstandingResolvedReference[] {
  if (!DEIXIS_PATTERN.test(text)) {
    return [];
  }

  const pageEntity = getPageEntity(pageContext);
  const selectedRows = getSelectedRows(pageContext);
  if (selectedRows.length > 1) {
    return selectedRows.map((row) => ({
      source: 'page_context',
      entityType: pageEntity?.entityType,
      entityId: row.id,
      confidence: 0.45,
      needsClarification: true,
      reason: 'multiple_candidates'
    }));
  }

  if (pageEntity?.entityType && pageEntity.entityId) {
    return [
      {
        source: 'page_context',
        entityType: pageEntity.entityType,
        entityId: pageEntity.entityId,
        confidence: 0.92,
        needsClarification: false,
        reason: 'page_context_entity'
      }
    ];
  }

  if (pageEntity?.entityType && !pageEntity.entityId) {
    return [
      {
        source: 'page_context',
        entityType: pageEntity.entityType,
        confidence: 0.3,
        needsClarification: true,
        reason: 'missing_entity_id'
      }
    ];
  }

  if (assistantContextState?.currentEntityType && assistantContextState.currentEntityId) {
    return [
      {
        source: 'context_state',
        entityType: assistantContextState.currentEntityType,
        entityId: assistantContextState.currentEntityId,
        confidence: 0.82,
        needsClarification: false,
        reason: 'context_state_entity'
      }
    ];
  }

  if (!RECORD_DEIXIS_PATTERN.test(text) || NAMED_RECORD_PATTERN.test(text)) return [];

  return [
    {
      source: 'page_context',
      confidence: 0.2,
      needsClarification: true,
      reason: 'missing_page_context'
    }
  ];
}

export function getPageEntity(pageContext: NormalizedPageContext | undefined): { entityType?: string; entityId?: string } | undefined {
  if (!pageContext) {
    return undefined;
  }

  return {
    entityType: pageContext.entityType,
    entityId: pageContext.entityId
  };
}

function getSelectedRows(pageContext: NormalizedPageContext | undefined): Array<{ id: string }> {
  return (pageContext?.selectedRows ?? []).map((row) => ({ id: row.id }));
}
