// Feature 019 D1/D3: an answer based on Tool evidence is the model's opening sentences followed by the data laid out by
// the server. The opening still streams (SSE), one sentence at a time: a sentence is sent once its numbers are found in
// the data; the first sentence that is not, is too long, or starts listing data ends the model's part. When no sentence
// was sent, a short server sentence takes its place. Answers without Tool evidence pass through unchanged.
import { acceptedNumbers, numbersIn, unsupportedNumbers } from './answer-number-check';
import type { GroundedGenerationContextV1 } from './grounded-generation.types';
import { renderToolEvidence } from './tool-evidence-renderer';

/** The opening may run to about two sentences (the prompt asks for 100 characters); past this many the model's part ends. */
export const MAX_LEAD_CHARACTERS = 120;
// A sentence (or clause) ends at end punctuation, a comma, or a line break.
const SENTENCE_END = /[。！？；，!?;,\n]/u;
const CLAUSE_COMMA = /[，,]$/u;
const COMPLETE_SENTENCE = /[。！？!?]$/u;
// A line that starts a list (「1.」「・」「-」) means the model began repeating the data.
const LIST_LINE = /(?:^|\n)\s*(?:\d+[.、)]|[・•*-]\s)/u;
// A clause that names this many records of a list (for example their numbers) repeats the data inline.
const INLINE_LIST_RECORDS = 3;
// Record values shorter than this (a status, a small number) are too common to identify a record.
const MIN_RECORD_KEY_LENGTH = 4;

export type LeadOutcome = 'MODEL' | 'NUMBER_NOT_IN_DATA' | 'TOO_LONG' | 'LISTED_DATA' | 'EMPTY';

export interface ComposedAnswer {
  readonly tail: string;
  readonly text: string;
  readonly outcome: LeadOutcome;
  readonly numbers: number;
  readonly unsupported: number;
}

export class ToolAnswerComposer {
  private readonly active: boolean;
  private readonly dataBlock: string;
  private readonly accepted: ReadonlySet<string>;
  /** For each record of a Tool list, its text values long enough to identify it. */
  private readonly records: readonly (readonly string[])[];
  /** Text received from the citation stream. */
  private received = '';
  /** Received text not yet split into sentences. */
  private pending = '';
  /** Accepted opening text (what has been or will be sent), without a comma still held back. */
  private lead = '';
  /**
   * A clause's trailing comma and line break, sent only with the next accepted clause: the opening never ends on a comma,
   * and the period the server may add after the last clause still follows text already sent.
   */
  private held = '';
  /** Everything sent so far. */
  private sent = '';
  private stopped: LeadOutcome | undefined;
  private numbers = 0;
  private unsupported = 0;

  constructor(private readonly context: GroundedGenerationContextV1) {
    this.active = context.toolEvidence.length > 0;
    this.dataBlock = context.toolEvidence.map((item) =>
      renderToolEvidence(item, item.periodLine ? { periodLine: item.periodLine, periodLabels: item.periodLabels ?? [] } : {})).join('\n\n');
    this.accepted = acceptedNumbers([this.dataBlock, context.currentQuestion.text,
      ...context.documentEvidence.map((item) => item.text)], context.toolEvidence.map((item) => item.facts));
    this.records = context.toolEvidence.flatMap((item) => listRecords(item.facts));
  }

  /** The text to send for one delta of the citation-checked stream: whole clauses whose numbers are in the data. */
  push(delta: string): string {
    if (!this.active) return delta;
    this.received += delta;
    this.pending += delta;
    const sent = this.drain();
    this.sent += sent;
    return sent;
  }

  /**
   * The rest of the answer once the model has finished: the remaining opening, the server data block, then the
   * stream's own closing (partial-coverage note and sources). `rendered` is the citation stream's finished output.
   */
  finish(rendered: Readonly<{ tail: string; text: string; body: string; suffix: string }>): ComposedAnswer {
    if (!this.active) return { tail: rendered.tail, text: rendered.text, outcome: 'MODEL', numbers: 0, unsupported: 0 };
    // The finished body only adds to what the stream already produced (citations become source numbers).
    if (!rendered.body.startsWith(this.received)) throw new Error('GENERATION_OUTPUT_INVALID');
    this.pending += rendered.body.slice(this.received.length);
    this.drain();
    if (this.pending.trim()) this.accept(this.pending);
    this.pending = '';
    let lead = this.lead.replace(/\s+$/u, '');
    if (!lead) {
      this.stopped ??= 'EMPTY';
      lead = this.serverLead();
    } else if (!COMPLETE_SENTENCE.test(lead)) lead += '。';
    const text = `${lead}\n\n${this.dataBlock}${rendered.suffix}`;
    if (!text.startsWith(this.sent)) throw new Error('GENERATION_OUTPUT_INVALID');
    return { tail: text.slice(this.sent.length), text, outcome: this.stopped ?? 'MODEL', numbers: this.numbers, unsupported: this.unsupported };
  }

  private drain(): string {
    let sent = '';
    for (let match = SENTENCE_END.exec(this.pending); match; match = SENTENCE_END.exec(this.pending)) {
      const clause = this.pending.slice(0, match.index + 1);
      this.pending = this.pending.slice(match.index + 1);
      sent += this.accept(clause);
    }
    return sent;
  }

  private accept(clause: string): string {
    if (this.stopped || !clause.trim()) return '';
    const listed = LIST_LINE.test(clause) || this.namedRecords(clause) >= INLINE_LIST_RECORDS;
    if (listed || (this.lead + this.held + clause).trim().length > MAX_LEAD_CHARACTERS) {
      this.stopped = listed ? 'LISTED_DATA' : 'TOO_LONG';
      return '';
    }
    this.numbers += numbersIn(clause).length;
    const missing = unsupportedNumbers(clause, this.accepted).length;
    if (missing > 0) {
      this.unsupported += missing;
      this.stopped = 'NUMBER_NOT_IN_DATA';
      return '';
    }
    const core = clause.replace(/\s+$/u, '');
    const comma = CLAUSE_COMMA.exec(core)?.[0] ?? '';
    const text = this.held + (comma ? core.slice(0, -1) : core);
    this.held = comma + clause.slice(core.length);
    this.lead += text;
    return text;
  }

  private namedRecords(clause: string): number {
    return this.records.filter((keys) => keys.some((key) => clause.includes(key))).length;
  }

  /** A short opening from the data alone, when the model's could not be used. */
  private serverLead(): string {
    return this.context.toolEvidence.some((item) => item.periodLine) ? '以下是這段期間的查詢結果。' : '以下是查詢結果。';
  }
}

/** The identifying text values of every record in the lists of one Tool evidence item's facts. */
function listRecords(value: unknown): string[][] {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => entry !== null && typeof entry === 'object' && !Array.isArray(entry)
      ? [Object.values(entry).filter((field): field is string => typeof field === 'string' && field.trim().length >= MIN_RECORD_KEY_LENGTH)]
      : []).filter((keys) => keys.length > 0);
  }
  if (value !== null && typeof value === 'object') return Object.values(value).flatMap(listRecords);
  return [];
}
