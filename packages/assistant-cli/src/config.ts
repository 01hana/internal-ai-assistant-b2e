import { globSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import type { Diagnostics } from './diagnostics';
import { checkSchema } from './schemas';

export const CONFIG_FILE = 'assistant.config.json';

/** File categories `assistant validate` knows, with the customer-repo layout (design D3) as defaults. */
export const DEFAULT_PATHS = Object.freeze({
  tools: ['tools/*/*.json'],
  provisionBundles: ['provision/*.json'],
  deployProfiles: ['deploy/*/deploy-profile.json'],
  capabilityPacks: ['capability-packs/*/*.json'],
  queryScope: ['query-scope/*.json'],
  assistantExperiences: ['assistant-experience/*.json'],
  connectorManifests: ['connector/manifests/*.json']
});

export type FileCategory = keyof typeof DEFAULT_PATHS;

export interface ProjectFile {
  /** Path relative to the validated directory, with `/` separators (what diagnostics show). */
  readonly file: string;
  readonly absolute: string;
}

export type ProjectFiles = Readonly<Record<FileCategory, readonly ProjectFile[]>>;

/** Reads `assistant.config.json` and lists the files of every category; undefined when the config is unusable. */
export function loadProjectFiles(directory: string, diagnostics: Diagnostics): ProjectFiles | undefined {
  const config = readJson(join(directory, CONFIG_FILE), CONFIG_FILE, diagnostics);
  if (config === undefined || !checkSchema('assistant-config', config, CONFIG_FILE, diagnostics)) return undefined;
  const configured = ((config as { paths?: Partial<Record<FileCategory, string[]>> }).paths) ?? {};
  const files = {} as Record<FileCategory, ProjectFile[]>;
  for (const category of Object.keys(DEFAULT_PATHS) as FileCategory[]) {
    const patterns = configured[category] ?? DEFAULT_PATHS[category];
    const matched = new Set<string>();
    patterns.forEach((pattern, index) => {
      const found = globSync(pattern, { cwd: directory });
      if (found.length === 0 && configured[category]) {
        diagnostics.add(CONFIG_FILE, `/paths/${category}/${index}`, 'CONFIG_PATTERN_EMPTY', `沒有符合 ${pattern} 的檔案`);
      }
      for (const entry of found) matched.add(resolve(directory, entry));
    });
    files[category] = [...matched].sort().map((absolute) => ({ absolute, file: displayPath(directory, absolute) }));
  }
  return files;
}

/** Parses a JSON file, reporting a missing or malformed file; undefined on failure. */
export function readJson(absolute: string, file: string, diagnostics: Diagnostics): unknown {
  let text: string;
  try {
    text = readFileSync(absolute, 'utf8');
  } catch {
    diagnostics.add(file, '', 'FILE_NOT_FOUND', '找不到檔案或無法讀取');
    return undefined;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    diagnostics.add(file, '', 'JSON_INVALID', error instanceof Error ? error.message : '不是有效的 JSON');
    return undefined;
  }
}

export function displayPath(directory: string, absolute: string): string {
  return relative(directory, absolute).split(sep).join('/');
}
