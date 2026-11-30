/** One validation finding: `<file>:<JSON pointer> <code> <message>`. File paths are relative to the validated directory. */
export interface Diagnostic {
  readonly file: string;
  readonly pointer: string;
  readonly code: string;
  readonly message: string;
}

export class Diagnostics {
  private readonly items: Diagnostic[] = [];

  add(file: string, pointer: string, code: string, message: string): void {
    this.items.push(Object.freeze({ file, pointer, code, message }));
  }

  get count(): number {
    return this.items.length;
  }

  sorted(): readonly Diagnostic[] {
    return [...this.items].sort((a, b) =>
      a.file.localeCompare(b.file) || a.pointer.localeCompare(b.pointer, undefined, { numeric: true }) || a.code.localeCompare(b.code));
  }
}

export function formatDiagnostic(diagnostic: Diagnostic): string {
  return `${diagnostic.file}:${diagnostic.pointer} ${diagnostic.code} ${diagnostic.message}`;
}

/** RFC 6901 pointer for the given path segments. */
export function pointer(...segments: readonly (string | number)[]): string {
  return segments.map((segment) => `/${String(segment).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');
}

/** Converts the core parsers' `$.quickReplies[1].label` paths to JSON pointers (`/quickReplies/1/label`). */
export function jsonPathToPointer(path: string): string {
  const segments = path.replace(/^\$/, '').match(/\.[^.[\]]+|\[\d+\]/g) ?? [];
  return pointer(...segments.map((segment) => (segment.startsWith('[') ? segment.slice(1, -1) : segment.slice(1))));
}
