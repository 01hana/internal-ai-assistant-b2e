// Pure planning for provision.mjs: load the delivered bundle, compare it with what the database already holds,
// and decide what to create. Nothing here touches the database, so every rule is unit-testable.
// Rule: identical → skip; any difference → conflict, and provisioning writes nothing (no update / disable / delete).
// A stored Tool version the bundle replaces with a higher version of the same Tool is superseded: left unchanged
// (the active Pack no longer binds it, and a rollback to the previous Pack still finds it), never a conflict.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

/** ToolDefinition columns compared with the delivered definition (plus isActive, which must be true). */
export const TOOL_FIELDS = Object.freeze(['description', 'resource', 'operation', 'riskLevel', 'hasSideEffect', 'requiresConfirmation',
  'requiresApproval', 'connectorKey', 'timeoutMs', 'inputSchema', 'outputSchema', 'requiredPermissions']);
const READ_ONLY_FLAGS = Object.freeze({ operation: 'read', hasSideEffect: false, requiresConfirmation: false, requiresApproval: false });

export class BundleError extends Error {}

/**
 * Reads the bundle and the Tool definition files it references. Full JSON Schema validation runs earlier on the
 * developer machine (`assistant validate`); here we re-check only the invariants provisioning depends on.
 */
export function loadBundle(bundleFile, read = (path) => readFileSync(path, 'utf8')) {
  const bundle = parse(read(bundleFile), bundleFile);
  if (bundle.schemaVersion !== 1) throw new BundleError('bundle schemaVersion 必須是 1');
  for (const key of ['customerId', 'integrationId', 'hostApp']) {
    if (typeof bundle[key] !== 'string' || bundle[key] === '') throw new BundleError(`bundle 缺少 ${key}`);
  }
  if (!Array.isArray(bundle.tools) || bundle.tools.length === 0) throw new BundleError('bundle 沒有任何 Tool');
  const seen = new Set();
  const tools = bundle.tools.map((entry, index) => {
    if (!entry || typeof entry.definition !== 'string') throw new BundleError(`tools[${index}] 缺少 definition`);
    const definition = parse(read(resolve(dirname(bundleFile), entry.definition)), entry.definition);
    const id = `${definition.name}@${definition.version}`;
    if (typeof definition.name !== 'string' || typeof definition.version !== 'string') throw new BundleError(`${entry.definition} 缺少 name 或 version`);
    if (seen.has(id)) throw new BundleError(`Tool ${id} 重複`);
    seen.add(id);
    for (const [field, value] of Object.entries(READ_ONLY_FLAGS)) {
      if (definition[field] !== value) throw new BundleError(`Tool ${id} 不是唯讀（${field} 必須是 ${JSON.stringify(value)}）`);
    }
    const missing = TOOL_FIELDS.filter((field) => !(field in definition));
    if (missing.length) throw new BundleError(`Tool ${id} 缺少欄位：${missing.join(', ')}`);
    const policy = entry.policy;
    if (!policy || typeof policy.enabled !== 'boolean' || !isStringArray(policy.requiredRoles) || !isStringArray(policy.requiredPermissionScopes)) {
      throw new BundleError(`Tool ${id} 的 policy 格式不正確`);
    }
    return Object.freeze({ definition, policy });
  });
  return Object.freeze({ customerId: bundle.customerId, integrationId: bundle.integrationId, hostApp: bundle.hostApp, tools });
}

/** The bundle must describe the same Customer, Integration and HostApp as the host's identity plan. */
export function contextConflicts(bundle, planContext) {
  return ['customerId', 'integrationId', 'hostApp']
    .filter((key) => bundle[key] !== planContext[key])
    .map((key) => `bundle 的 ${key}（${bundle[key]}）與主機 identity-plan（${planContext[key]}）不同`);
}

/**
 * Existing ToolDefinitions with a bundled name (each with this Customer's policies) against the bundle.
 * A stored version the bundle does not list is a conflict: a new version is added only by an explicit new bundle entry.
 */
export function toolConflicts(existingTools, bundle) {
  const conflicts = [];
  for (const stored of existingTools) {
    const entry = bundle.tools.find(({ definition }) => definition.name === stored.name && definition.version === stored.version);
    if (!entry && isSuperseded(stored, bundle)) continue;
    if (!entry) { conflicts.push(`ToolDefinition ${stored.name}@${stored.version} 不在 bundle 清單`); continue; }
    for (const field of TOOL_FIELDS) {
      if (!isDeepStrictEqual(stored[field], entry.definition[field])) conflicts.push(`ToolDefinition ${stored.name}@${stored.version} 的 ${field} 不同（同一版本內容不可改，請提升版本號）`);
    }
    if (!stored.isActive) conflicts.push(`ToolDefinition ${stored.name}@${stored.version} 不是啟用狀態`);
    const policy = stored.customerPolicies?.[0];
    if (policy && !samePolicy(policy, entry.policy)) conflicts.push(`${stored.name}@${stored.version} 的 Customer 政策內容不同`);
  }
  return conflicts;
}

/** Stored Tool versions the bundle replaces with a higher version of the same Tool (reported, left unchanged). */
export function supersededTools(existingTools, bundle) {
  return existingTools.filter((stored) => isSuperseded(stored, bundle)).map((stored) => `${stored.name}@${stored.version}`).sort();
}

function isSuperseded(stored, bundle) {
  const sameTool = bundle.tools.filter(({ definition }) => definition.name === stored.name);
  return !sameTool.some(({ definition }) => definition.version === stored.version) &&
    sameTool.some(({ definition }) => compareVersions(definition.version, stored.version) > 0);
}

/** Semantic version order (x.y.z, a pre-release sorts before its release); NaN for anything else. */
export function compareVersions(left, right) {
  const parse = (value) => /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(value);
  const a = parse(left);
  const b = parse(right);
  if (!a || !b) return Number.NaN;
  for (let index = 1; index <= 3; index++) if (Number(a[index]) !== Number(b[index])) return Number(a[index]) - Number(b[index]);
  if (a[4] === b[4]) return 0;
  if (a[4] === undefined) return 1;
  if (b[4] === undefined) return -1;
  return a[4] < b[4] ? -1 : 1;
}

/** Which ToolDefinitions and CustomerToolPolicies still need to be created (call only when there are no conflicts). */
export function toolWrites(existingTools, bundle) {
  return bundle.tools.map((entry) => {
    const stored = existingTools.find((tool) => tool.name === entry.definition.name && tool.version === entry.definition.version);
    return Object.freeze({ entry, existing: stored, createDefinition: !stored, createPolicy: !stored?.customerPolicies?.[0] });
  });
}

function samePolicy(stored, wanted) {
  return stored.enabled === wanted.enabled
    && isDeepStrictEqual([...stored.requiredRoles].sort(), [...wanted.requiredRoles].sort())
    && isDeepStrictEqual([...stored.requiredPermissionScopes].sort(), [...wanted.requiredPermissionScopes].sort());
}

function parse(text, label) {
  try { return JSON.parse(text); } catch { throw new BundleError(`${label} 不是有效的 JSON`); }
}

function isStringArray(value) {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item !== '');
}

