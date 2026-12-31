import { ToolAnswerComposer } from '../../src/assistant/generation/tool-answer-composer';
import type { GroundedGenerationContextV1 } from '../../src/assistant/generation/grounded-generation.types';

// Feature 019 D1/D3: the opening streams clause by clause once its numbers are in the data; the server's data follows.
const context = (overrides: Partial<GroundedGenerationContextV1> = {}): GroundedGenerationContextV1 => ({
  version: '1', coverage: 'COMPLETE',
  currentQuestion: { trustClass: 'UNTRUSTED_USER_TEXT', text: '本週有哪些紀錄？' },
  priorExchanges: [], documentEvidence: [],
  toolEvidence: [{
    evidenceRefId: 'evidence-1', citationId: 'citation-1', trustClass: 'SERVER_PROJECTED_TOOL_EVIDENCE',
    facts: { totalCount: 25, truncated: true, items: [{ recordNo: 'R-1001', status: 'open' }, { recordNo: 'R-1002', status: 'done' }] },
    fieldMetadata: {
      totalCount: { labels: ['符合條件的紀錄'], unit: '筆' }, truncated: { labels: ['只列出前幾筆'] },
      items: { labels: ['紀錄'], itemLabels: { recordNo: '單號', status: '狀態' }, itemOrder: ['recordNo', 'status'],
        itemFields: { status: { valueLabels: { open: '處理中', done: '完成' } } } }
    },
    periodLine: '到期日：本週（2026-12-14～2026-12-20）'
  }],
  unsupportedNeeds: [], allowedCitationIds: ['citation-1'], allowedEvidenceRefIds: ['evidence-1'],
  ...overrides
});
const DATA = ['到期日：本週（2026-12-14～2026-12-20）', '紀錄：共 25 筆（只列出前 2 筆）', '1. 單號 R-1001，狀態 處理中', '2. 單號 R-1002，狀態 完成'].join('\n');
const SOURCES = '\n\n資料來源：內部資料查詢';
const finished = (body: string) => ({ body, suffix: SOURCES, text: body + SOURCES, tail: '' });

/** Streams `chunks` through a composer, returning every sent delta and the finished answer. */
function stream(chunks: readonly string[], ctx = context()) {
  const composer = new ToolAnswerComposer(ctx);
  const deltas = chunks.map((chunk) => composer.push(chunk));
  const done = composer.finish(finished(chunks.join('')));
  return { deltas, done, sentText: deltas.join('') + done.tail };
}

describe('ToolAnswerComposer', () => {
  it('streams the opening clause by clause, then appends the data and the sources', () => {
    const { deltas, done, sentText } = stream(['本週到期的紀錄共 25', ' 筆，', '這裡列出前 2 筆。']);
    expect(deltas).toEqual(['', '本週到期的紀錄共 25 筆', '，這裡列出前 2 筆。']);
    expect(done.text).toBe(`本週到期的紀錄共 25 筆，這裡列出前 2 筆。\n\n${DATA}${SOURCES}`);
    expect(sentText).toBe(done.text);
    expect(done.outcome).toBe('MODEL');
  });

  it('never sends a clause whose number is not in the data, and keeps the clauses already sent', () => {
    const { deltas, done, sentText } = stream(['本週到期的紀錄共 25 筆，', '其中 9 筆已完成。']);
    expect(deltas.join('')).not.toContain('9');
    expect(done.text).toBe(`本週到期的紀錄共 25 筆。\n\n${DATA}${SOURCES}`);
    expect(sentText).toBe(done.text);
    expect(done).toMatchObject({ outcome: 'NUMBER_NOT_IN_DATA', unsupported: 1 });
  });

  it('uses a server opening when no clause could be sent', () => {
    const { done, sentText } = stream(['本週到期的紀錄共 30 筆。']);
    expect(done.text).toBe(`以下是這段期間的查詢結果。\n\n${DATA}${SOURCES}`);
    expect(sentText).toBe(done.text);
    expect(done.outcome).toBe('NUMBER_NOT_IN_DATA');
  });

  it('ends the opening when the model starts listing the data or runs too long', () => {
    const listed = stream(['本週共 25 筆。\n', '1. R-1001']);
    expect(listed.done.text).toBe(`本週共 25 筆。\n\n${DATA}${SOURCES}`);
    expect(listed.done.outcome).toBe('LISTED_DATA');
    const long = stream([`${'很長的說明'.repeat(40)}。`]);
    expect(long.done.outcome).toBe('TOO_LONG');
    expect(long.done.text.startsWith('以下是這段期間的查詢結果。')).toBe(true);
  });

  it('holds back a line break so the period added after an unfinished last line follows the sent text', () => {
    const broken = stream(['本週共 25 筆\n', '其中 2 筆處理中\n']);
    expect(broken.done.text).toBe(`本週共 25 筆\n其中 2 筆處理中。\n\n${DATA}${SOURCES}`);
    expect(broken.sentText).toBe(broken.done.text);
    expect(broken.deltas).toEqual(['本週共 25 筆', '\n其中 2 筆處理中']);
    const stopped = stream(['本週共 25 筆\n', '共 99 筆。']);
    expect(stopped.done.text).toBe(`本週共 25 筆。\n\n${DATA}${SOURCES}`);
    expect(stopped.sentText).toBe(stopped.done.text);
  });

  it('ends the opening when one clause names three or more records of the list, such as every record number', () => {
    const base = context();
    const three = context({ toolEvidence: [{ ...base.toolEvidence[0], facts: { totalCount: 25, truncated: true, items: [
      { recordNo: 'R-1001', status: 'open' }, { recordNo: 'R-1002', status: 'done' }, { recordNo: 'R-1003', status: 'open' }] } }] });
    const inline = stream(['本週共 25 筆，', '單號為 R-1001、R-1002、R-1003。'], three);
    expect(inline.done.text.startsWith('本週共 25 筆。\n\n')).toBe(true);
    expect(inline.done.outcome).toBe('LISTED_DATA');
    // Two records, or several values that are not records (a summary of measures), are still a conclusion.
    expect(stream(['最早到期的是 R-1001 與 R-1002。'], three).done.outcome).toBe('MODEL');
    expect(stream(['多數是處理中、完成與退回。']).done.outcome).toBe('MODEL');
  });

  it('passes an answer without Tool evidence through unchanged', () => {
    const composer = new ToolAnswerComposer(context({ toolEvidence: [], documentEvidence: [
      { evidenceRefId: 'doc-1', citationId: 'citation-1', trustClass: 'UNTRUSTED_DOCUMENT_EVIDENCE', text: '規定' }] }));
    expect(composer.push('依規定 3 天內完成，')).toBe('依規定 3 天內完成，');
    expect(composer.finish({ body: 'x', suffix: '', text: 'whole', tail: 'rest' })).toMatchObject({ text: 'whole', tail: 'rest', outcome: 'MODEL' });
  });

  it('lays out the same data whatever the model writes', () => {
    const first = stream(['本週共 25 筆。']).done.text.split('\n\n').slice(1).join('\n\n');
    const second = stream(['這週到期的有 25 筆紀錄，以下列出 2 筆。']).done.text.split('\n\n').slice(1).join('\n\n');
    expect(first).toBe(second);
  });
});
