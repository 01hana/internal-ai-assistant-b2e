// Feature 019 D3: every number the model writes in an answer's opening sentences must be one the data holds. Pure
// functions: numbers are read from text and from Tool facts, normalized, and compared as text.

/** A number as written: a whole date, a month and day, a time, or a plain number (with whether it was a percentage). */
type NumberToken = Readonly<{ kind: 'date' | 'monthDay' | 'time' | 'number'; value: string; percent?: boolean }>;

const FULL_DATE = /(?<!\d)(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?:\s*日)?(?!\d)/g;
const MONTH_DAY = /(?<![\d/.-])(\d{1,2})\s*(?:\/|月)\s*(\d{1,2})(?:\s*日)?(?![\d/])/g;
const TIME = /(?<!\d)(\d{1,2}):(\d{2})(?!\d)/g;
const NUMBER = /(?<![\dA-Za-z_])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?\s*(%|％)?/g;
// Letters right before a number make it part of an identifier (R-1001, OS2026…), which is checked as a whole.
const IDENTIFIER = /[A-Za-z][A-Za-z0-9_-]*\d[A-Za-z0-9_-]*/g;

const pad = (value: string) => value.padStart(2, '0');
const canonical = (value: number) => String(Math.round(value * 100) / 100);

/** The numbers in a text, each written once in canonical form. Identifiers are kept whole as their own tokens. */
export function numbersIn(text: string): NumberToken[] {
  // Source numbers the answer adds itself (〔1〕) are not facts.
  let rest = text.replace(/〔\d{1,2}〕/gu, ' ').normalize('NFKC');
  const tokens: NumberToken[] = [];
  const take = (pattern: RegExp, read: (match: RegExpExecArray) => NumberToken) => {
    rest = rest.replace(pattern, (...args) => {
      const match = args as unknown as RegExpExecArray;
      tokens.push(read(match));
      return ' ';
    });
  };
  take(IDENTIFIER, (match) => ({ kind: 'number', value: match[0].toUpperCase() }));
  take(FULL_DATE, (match) => ({ kind: 'date', value: `${match[1]}-${pad(match[2])}-${pad(match[3])}` }));
  take(TIME, (match) => ({ kind: 'time', value: `${pad(match[1])}:${match[2]}` }));
  take(MONTH_DAY, (match) => ({ kind: 'monthDay', value: `${pad(match[1])}-${pad(match[2])}` }));
  take(NUMBER, (match) => {
    const number = Number(`${match[1].replace(/,/g, '')}${match[2] ? `.${match[2]}` : ''}`);
    return { kind: 'number', value: canonical(number), ...(match[3] ? { percent: true } : {}) };
  });
  return tokens;
}

/** The values a sentence may state: every number in the given texts and Tool facts, with the parts of each date. */
export function acceptedNumbers(texts: readonly string[], facts: readonly unknown[]): ReadonlySet<string> {
  const accepted = new Set<string>();
  const addToken = (token: NumberToken) => {
    accepted.add(`${token.kind}:${token.value}`);
    if (token.kind === 'date') {
      const [year, month, day] = token.value.split('-');
      accepted.add(`monthDay:${month}-${day}`);
      for (const part of [year, month, day]) accepted.add(`number:${canonical(Number(part))}`);
    }
    if (token.kind === 'number' && /^-?\d+(\.\d+)?$/.test(token.value)) {
      // A ratio may be written as a percentage, and a percentage as a ratio.
      accepted.add(`number:${canonical(Number(token.value) * 100)}`);
      accepted.add(`number:${canonical(Number(token.value) / 100)}`);
    }
  };
  for (const text of texts) numbersIn(text).forEach(addToken);
  const visit = (value: unknown): void => {
    if (typeof value === 'number' && Number.isFinite(value)) addToken({ kind: 'number', value: canonical(value) });
    else if (typeof value === 'string') numbersIn(value).forEach(addToken);
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  facts.forEach(visit);
  return accepted;
}

/** The numbers of a sentence the accepted values do not hold. */
export function unsupportedNumbers(sentence: string, accepted: ReadonlySet<string>): readonly string[] {
  return numbersIn(sentence).filter((token) => !accepted.has(`${token.kind}:${token.value}`)).map((token) => token.value);
}
