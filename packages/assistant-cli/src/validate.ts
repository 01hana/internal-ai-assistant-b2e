import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { CONFIG_FILE, loadProjectFiles } from './config';
import { type Diagnostic, Diagnostics } from './diagnostics';
import { checkEnvironment } from './environments';
import { checkFiles } from './files';
import { checkToolsLock, type LockResult, lockTools, TOOLS_LOCK_FILE } from './tools-lock';

export interface ValidationReport {
  readonly ok: boolean;
  readonly directory: string;
  /** Number of files found per category (`tools`, `capabilityPacks`, …). */
  readonly files: Readonly<Record<string, number>>;
  readonly diagnostics: readonly Diagnostic[];
  /** Findings that do not fail validation (Feature 019 D5: a Tool definition not yet locked). */
  readonly warnings: readonly Diagnostic[];
}

/**
 * Validates a customer repo offline with the Core's own parsers and rules: every file on its own, then each
 * deploy-profile environment as one delivery. Reads files only; no database, network or Nest.
 */
export async function validateProject(directory: string): Promise<ValidationReport> {
  const root = resolve(directory);
  const diagnostics = new Diagnostics();
  const warnings = new Diagnostics();
  let files: Readonly<Record<string, number>> = {};
  if (!isDirectory(root)) {
    diagnostics.add(CONFIG_FILE, '', 'DIRECTORY_NOT_FOUND', `${root} 不是目錄`);
  } else {
    const project = loadProjectFiles(root, diagnostics);
    if (project) {
      const index = await checkFiles(project, diagnostics);
      files = index.counts;
      for (const profile of index.profiles) await checkEnvironment(root, profile, index, diagnostics);
      checkToolsLock(root, project.tools, diagnostics, warnings);
    }
  }
  return Object.freeze({ ok: diagnostics.count === 0, directory: root, files, diagnostics: diagnostics.sorted(),
    warnings: warnings.sorted() });
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export interface LockReport extends LockResult {
  readonly directory: string;
  /** Configuration problems that kept the Tool definitions from being listed. */
  readonly diagnostics: readonly Diagnostic[];
}

/** Feature 019 D5: adds the Tool definitions missing from `tools/tools.lock.json`; never rewrites an entry. */
export function lockProject(directory: string): LockReport {
  const root = resolve(directory);
  const diagnostics = new Diagnostics();
  const project = isDirectory(root) ? loadProjectFiles(root, diagnostics) : undefined;
  if (!isDirectory(root)) diagnostics.add(CONFIG_FILE, '', 'DIRECTORY_NOT_FOUND', `${root} 不是目錄`);
  if (!project) return Object.freeze({ ok: false, directory: root, file: TOOLS_LOCK_FILE, added: [], changed: [], diagnostics: diagnostics.sorted() });
  return Object.freeze({ ...lockTools(root, project.tools), directory: root, diagnostics: diagnostics.sorted() });
}
