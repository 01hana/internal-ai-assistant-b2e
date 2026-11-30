import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { CONFIG_FILE, loadProjectFiles } from './config';
import { type Diagnostic, Diagnostics } from './diagnostics';
import { checkEnvironment } from './environments';
import { checkFiles } from './files';

export interface ValidationReport {
  readonly ok: boolean;
  readonly directory: string;
  /** Number of files found per category (`tools`, `capabilityPacks`, …). */
  readonly files: Readonly<Record<string, number>>;
  readonly diagnostics: readonly Diagnostic[];
}

/**
 * Validates a customer repo offline with the Core's own parsers and rules: every file on its own, then each
 * deploy-profile environment as one delivery. Reads files only; no database, network or Nest.
 */
export async function validateProject(directory: string): Promise<ValidationReport> {
  const root = resolve(directory);
  const diagnostics = new Diagnostics();
  let files: Readonly<Record<string, number>> = {};
  if (!isDirectory(root)) {
    diagnostics.add(CONFIG_FILE, '', 'DIRECTORY_NOT_FOUND', `${root} 不是目錄`);
  } else {
    const project = loadProjectFiles(root, diagnostics);
    if (project) {
      const index = await checkFiles(project, diagnostics);
      files = index.counts;
      for (const profile of index.profiles) await checkEnvironment(root, profile, index, diagnostics);
    }
  }
  return Object.freeze({ ok: diagnostics.count === 0, directory: root, files, diagnostics: diagnostics.sorted() });
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
