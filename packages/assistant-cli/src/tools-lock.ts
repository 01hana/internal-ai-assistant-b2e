import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectFile } from './config';
import type { Diagnostics } from './diagnostics';
import { pointer } from './diagnostics';

// Feature 019 D5: Tool definitions that were deployed must not change under the same version. The customer repo keeps
// `tools/tools.lock.json` with a hash of every Tool definition; `assistant validate` compares the files with it and
// `assistant lock` only ever adds entries.

export const TOOLS_LOCK_FILE = 'tools/tools.lock.json';

export interface ToolsLockV1 {
  readonly version: '1';
  /** `<name>@<version>` → SHA-256 (hex) of the definition's canonical JSON. */
  readonly tools: Readonly<Record<string, string>>;
}

/** A Tool definition file with its identity and hash; files that are not JSON or lack a name and version are skipped. */
interface HashedTool {
  readonly id: string;
  readonly file: string;
  readonly hash: string;
}

/** JSON with object keys sorted and no whitespace, so formatting and key order never change the hash. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function toolDefinitionHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

function hashedTools(files: readonly ProjectFile[]): HashedTool[] {
  const tools: HashedTool[] = [];
  for (const entry of files) {
    let value: unknown;
    try {
      value = JSON.parse(readFileSync(entry.absolute, 'utf8'));
    } catch {
      continue;
    }
    const { name, version } = (value ?? {}) as { name?: unknown; version?: unknown };
    if (typeof name !== 'string' || typeof version !== 'string') continue;
    tools.push({ id: `${name}@${version}`, file: entry.file, hash: toolDefinitionHash(value) });
  }
  return tools;
}

const HASH = /^[0-9a-f]{64}$/;
const TOOL_ID = /^[^@\s]+@[^@\s]+$/;

function readLock(root: string): { lock?: ToolsLockV1; present: boolean; invalid?: string } {
  const path = join(root, TOOLS_LOCK_FILE);
  if (!existsSync(path)) return { present: false };
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return { present: true, invalid: '' };
  }
  const record = value as { version?: unknown; tools?: unknown };
  if (value === null || typeof value !== 'object' || Array.isArray(value) || record.version !== '1' ||
    Object.keys(value).some((key) => key !== 'version' && key !== 'tools') ||
    record.tools === null || typeof record.tools !== 'object' || Array.isArray(record.tools)) return { present: true, invalid: '' };
  for (const [id, hash] of Object.entries(record.tools as Record<string, unknown>)) {
    if (!TOOL_ID.test(id) || typeof hash !== 'string' || !HASH.test(hash)) return { present: true, invalid: pointer('tools', id) };
  }
  return { present: true, lock: { version: '1', tools: record.tools as Record<string, string> } };
}

/** Compares the Tool definition files with the lock: changed or removed locked definitions are errors. */
export function checkToolsLock(root: string, files: readonly ProjectFile[], diagnostics: Diagnostics, warnings: Diagnostics): void {
  const { lock, present, invalid } = readLock(root);
  if (!present) {
    if (files.length > 0) warnings.add(TOOLS_LOCK_FILE, '', 'TOOLS_LOCK_MISSING', '尚未建立 Tool 定義鎖定清單，請執行 assistant lock');
    return;
  }
  if (!lock) {
    diagnostics.add(TOOLS_LOCK_FILE, invalid ?? '', 'TOOLS_LOCK_INVALID', '鎖定清單的格式不正確（{ "version": "1", "tools": { "<name>@<version>": "<sha256>" } }）');
    return;
  }
  const tools = hashedTools(files);
  const byId = new Map(tools.map((tool) => [tool.id, tool]));
  for (const [id, hash] of Object.entries(lock.tools)) {
    const tool = byId.get(id);
    if (!tool) {
      diagnostics.add(TOOLS_LOCK_FILE, pointer('tools', id), 'TOOL_DEFINITION_REMOVED', `${id} 已鎖定，但找不到它的定義檔；已部署的版本不能刪除`);
    } else if (tool.hash !== hash) {
      diagnostics.add(tool.file, '', 'TOOL_DEFINITION_CHANGED', `${id} 的內容與鎖定時不同；修改 Tool 定義請建立新的版本`);
    }
  }
  for (const tool of tools) {
    if (!Object.prototype.hasOwnProperty.call(lock.tools, tool.id)) {
      warnings.add(tool.file, '', 'TOOL_DEFINITION_UNLOCKED', `${tool.id} 尚未鎖定，請執行 assistant lock`);
    }
  }
}

export interface LockResult {
  readonly ok: boolean;
  readonly file: string;
  /** Entries added by this run. */
  readonly added: readonly string[];
  /** Locked entries whose definition no longer matches; never rewritten. */
  readonly changed: readonly string[];
  /** Malformed lock file: nothing is written. */
  readonly invalid?: true;
}

/** Adds every Tool definition missing from the lock; existing entries are never rewritten. */
export function lockTools(root: string, files: readonly ProjectFile[]): LockResult {
  const { lock, present } = readLock(root);
  if (present && !lock) return { ok: false, file: TOOLS_LOCK_FILE, added: [], changed: [], invalid: true };
  const existing: Record<string, string> = { ...(lock?.tools ?? {}) };
  const added: string[] = [];
  const changed: string[] = [];
  for (const tool of hashedTools(files)) {
    if (!Object.prototype.hasOwnProperty.call(existing, tool.id)) {
      existing[tool.id] = tool.hash;
      added.push(tool.id);
    } else if (existing[tool.id] !== tool.hash) {
      changed.push(tool.id);
    }
  }
  if (added.length > 0) {
    const sorted = Object.fromEntries(Object.keys(existing).sort().map((id) => [id, existing[id]]));
    writeFileSync(join(root, TOOLS_LOCK_FILE), `${JSON.stringify({ version: '1', tools: sorted }, null, 2)}\n`);
  }
  return { ok: changed.length === 0, file: TOOLS_LOCK_FILE, added: added.sort(), changed: changed.sort() };
}
