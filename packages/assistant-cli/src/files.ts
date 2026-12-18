import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { parseConnectorOperationManifestV1, type ConnectorOperationManifestV1 } from '@ideaxpress/connector-runtime-contract';
import { OperationManifestRegistry } from '../../../apps/customer-connector-runtime/src/manifest/operation-manifest.registry';
import { parseAssistantExperiencePayload } from '../../../src/assistant-experience/assistant-experience.parser';
import type { AssistantExperiencePayloadV1 } from '../../../src/assistant-experience/assistant-experience.types';
import { type CapabilityToolSource, validateCapabilityCatalogBindings } from '../../../src/capabilities/capability-binding.rules';
import { buildScopedCatalogs } from '../../../src/capabilities/capability-catalog.build';
import { parseCustomerCapabilityPackJsonV1 } from '../../../src/capabilities/capability-pack.parser';
import type { CustomerCapabilityPackV1 } from '../../../src/capabilities/capability-pack.types';
import { parseQueryScopePolicyConfigJsonV1, type QueryScopePolicyConfigV1 } from '../../../src/query-scope/query-scope-config';
import { toolFieldDisplayProblems } from '../../../src/tools/tool-field-display';
import { normalizeToolJsonSchema, validateNamedToolOperation } from '../../../src/tools/tool-operation-validation';
import type { RegisteredToolDefinition } from '../../../src/tools/tool-registry.types';
import { type ProjectFile, type ProjectFiles, readJson } from './config';
import { type Diagnostics, jsonPathToPointer, pointer } from './diagnostics';
import { checkSchema } from './schemas';

// Structural checks of every file on its own; cross-file checks per environment live in environments.ts.

export interface ToolDefinitionJson {
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly operation: string;
  readonly riskLevel: string;
  readonly hasSideEffect: boolean;
  readonly requiresConfirmation: boolean;
  readonly requiresApproval: boolean;
  readonly connectorKey: string;
  readonly timeoutMs: number;
  readonly requiredPermissions: readonly string[];
  readonly inputSchema: unknown;
  readonly outputSchema: unknown;
}

export interface BundleJson {
  readonly customerId: string;
  readonly integrationId: string;
  readonly hostApp: string;
  readonly tools: readonly Readonly<{ definition: string }>[];
}

export interface DeployProfileJson {
  readonly context: Readonly<Record<'customerId' | 'integrationId' | 'hostApp', string>>;
  readonly connector: Readonly<{
    key: string;
    operations: readonly Readonly<{ key: string; version: string }>[];
    manifestFiles: readonly string[];
    credentialProfiles: readonly Readonly<{ credentialProfileRef: string }>[];
    upstreams: readonly Readonly<{ upstreamServiceRef: string }>[];
  }>;
  readonly core: Readonly<{
    capabilityPacks: readonly Readonly<{ file: string; source: string }>[];
    assistantExperience: string;
    queryScopePolicies?: readonly Readonly<{ file: string; source: string }>[];
  }>;
}

export type Loaded<T> = ProjectFile & { readonly value: T };
export type BundleFile = Loaded<BundleJson> & { readonly tools: readonly Loaded<ToolDefinitionJson>[] };

export interface ProjectIndex {
  readonly tools: ReadonlyMap<string, Loaded<ToolDefinitionJson>>;
  readonly bundles: readonly BundleFile[];
  readonly profiles: readonly Loaded<DeployProfileJson>[];
  readonly packs: ReadonlyMap<string, Loaded<CustomerCapabilityPackV1>>;
  readonly experiences: ReadonlyMap<string, Loaded<AssistantExperiencePayloadV1>>;
  /** Keyed by absolute path, like Packs: deploy profiles reference policies by their source. */
  readonly queryScopes: ReadonlyMap<string, Loaded<QueryScopePolicyConfigV1>>;
  /** Keyed by file name: deploy profiles reference manifests by their in-image file name. */
  readonly manifests: ReadonlyMap<string, Loaded<ConnectorOperationManifestV1>>;
  readonly counts: Readonly<Record<string, number>>;
}

export const toolId = (name: string, version: string): string => `${name}@${version}`;

export async function checkFiles(files: ProjectFiles, diagnostics: Diagnostics): Promise<ProjectIndex> {
  const tools = checkTools(files.tools, diagnostics);
  const packs = await checkPacks(files.capabilityPacks, tools, diagnostics);
  const queryScopes = new Map<string, Loaded<QueryScopePolicyConfigV1>>();
  for (const entry of files.queryScope) {
    try {
      queryScopes.set(entry.absolute, { ...entry, value: parseQueryScopePolicyConfigJsonV1(readFileSync(entry.absolute)) });
    } catch {
      diagnostics.add(entry.file, '', 'QUERY_SCOPE_INVALID', 'query-scope 設定的結構或詞彙不正確');
    }
  }
  return {
    tools,
    bundles: checkBundles(files.provisionBundles, tools, diagnostics),
    profiles: loadValid(files.deployProfiles, 'deploy-profile', diagnostics) as Loaded<DeployProfileJson>[],
    packs,
    experiences: checkExperiences(files.assistantExperiences, diagnostics),
    queryScopes,
    manifests: checkManifests(files.connectorManifests, diagnostics),
    counts: Object.fromEntries(Object.entries(files).map(([category, list]) => [category, list.length]))
  };
}

/** Exact-version Tool lookup over Tool definition files, with the registry's executable-Tool rules. */
export function toolSource(definitions: Iterable<Loaded<ToolDefinitionJson>>): CapabilityToolSource {
  const registered = new Map<string, RegisteredToolDefinition>();
  for (const { value } of definitions) registered.set(toolId(value.name, value.version), toRegisteredTool(value));
  return {
    resolveExactExecutableTool: async (toolKey, version) => {
      const tool = registered.get(toolId(toolKey, version));
      if (!tool) return { deniedReason: 'tool_not_registered' };
      if (tool.operation !== 'read' || tool.hasSideEffect) return { deniedReason: 'operation_denied' };
      return { tool };
    },
    validateNamedOperation: validateNamedToolOperation
  };
}

function toRegisteredTool(value: ToolDefinitionJson): RegisteredToolDefinition {
  return {
    id: toolId(value.name, value.version),
    key: value.name,
    name: value.name,
    version: value.version,
    description: value.description,
    operation: value.operation as RegisteredToolDefinition['operation'],
    riskLevel: value.riskLevel as RegisteredToolDefinition['riskLevel'],
    active: true,
    connectorKey: value.connectorKey,
    timeoutMs: value.timeoutMs,
    requiredPermissionScopes: [...value.requiredPermissions],
    inputSchema: normalizeToolJsonSchema(value.inputSchema),
    outputSchema: normalizeToolJsonSchema(value.outputSchema),
    hasSideEffect: value.hasSideEffect,
    requiresConfirmation: value.requiresConfirmation,
    requiresApproval: value.requiresApproval
  };
}

function checkTools(entries: readonly ProjectFile[], diagnostics: Diagnostics): Map<string, Loaded<ToolDefinitionJson>> {
  const tools = new Map<string, Loaded<ToolDefinitionJson>>();
  for (const tool of loadValid(entries, 'tool-definition', diagnostics) as Loaded<ToolDefinitionJson>[]) {
    const id = toolId(tool.value.name, tool.value.version);
    const existing = tools.get(id);
    if (existing) diagnostics.add(tool.file, '/name', 'TOOL_DUPLICATE', `${id} 已定義於 ${existing.file}`);
    else tools.set(id, tool);
    // Feature 018 D5: display keywords the result projector relies on; an invalid one would fail every Tool call.
    for (const problem of toolFieldDisplayProblems((tool.value as { outputSchema?: unknown }).outputSchema, '/outputSchema')) {
      diagnostics.add(tool.file, problem.pointer, 'TOOL_DISPLAY_INVALID', problem.message);
    }
  }
  return tools;
}

function checkBundles(entries: readonly ProjectFile[], tools: ReadonlyMap<string, Loaded<ToolDefinitionJson>>, diagnostics: Diagnostics): BundleFile[] {
  const byPath = new Map([...tools.values()].map((tool) => [tool.absolute, tool]));
  return (loadValid(entries, 'provision-bundle', diagnostics) as Loaded<BundleJson>[]).map((bundle) => {
    const resolved: Loaded<ToolDefinitionJson>[] = [];
    const seen = new Set<string>();
    bundle.value.tools.forEach(({ definition }, index) => {
      const tool = byPath.get(resolve(dirname(bundle.absolute), definition));
      const at = pointer('tools', index, 'definition');
      if (!tool) return diagnostics.add(bundle.file, at, 'BUNDLE_TOOL_MISSING', `${definition} 不是有效的 Tool 定義檔`);
      const id = toolId(tool.value.name, tool.value.version);
      if (seen.has(id)) return diagnostics.add(bundle.file, at, 'BUNDLE_TOOL_DUPLICATE', `${id} 重複列出`);
      seen.add(id);
      resolved.push(tool);
    });
    return { ...bundle, tools: resolved };
  });
}

async function checkPacks(entries: readonly ProjectFile[], tools: ReadonlyMap<string, Loaded<ToolDefinitionJson>>, diagnostics: Diagnostics):
  Promise<Map<string, Loaded<CustomerCapabilityPackV1>>> {
  const packs = new Map<string, Loaded<CustomerCapabilityPackV1>>();
  const source = toolSource(tools.values());
  for (const entry of entries) {
    let pack: CustomerCapabilityPackV1;
    try {
      pack = parseCustomerCapabilityPackJsonV1(readFileSync(entry.absolute));
    } catch {
      diagnostics.add(entry.file, '', 'CAPABILITY_PACK_INVALID', 'Capability Pack 的結構不正確（欄位、識別碼格式、數量上限或重複項目）');
      continue;
    }
    packs.set(entry.absolute, { ...entry, value: pack });
    let targetsDefined = true;
    pack.bindings.forEach(({ target }, index) => {
      if (tools.has(toolId(target.toolKey, target.toolVersion))) return;
      targetsDefined = false;
      diagnostics.add(entry.file, pointer('bindings', index, 'target'), 'TOOL_NOT_DEFINED', `${toolId(target.toolKey, target.toolVersion)} 沒有 Tool 定義檔`);
    });
    if (!targetsDefined) continue;
    try {
      for (const catalog of buildScopedCatalogs([pack])) await validateCapabilityCatalogBindings(catalog, source);
    } catch (error) {
      diagnostics.add(entry.file, '', errorCode(error, 'CAPABILITY_BINDING_INVALID'),
        'binding 與能力宣告或 Tool 的 inputSchema 不相容，或同一能力的 binding 條件重疊');
    }
  }
  return packs;
}

function checkExperiences(entries: readonly ProjectFile[], diagnostics: Diagnostics): Map<string, Loaded<AssistantExperiencePayloadV1>> {
  const experiences = new Map<string, Loaded<AssistantExperiencePayloadV1>>();
  for (const entry of entries) {
    const value = readJson(entry.absolute, entry.file, diagnostics);
    if (value === undefined) continue;
    const result = parseAssistantExperiencePayload(value);
    if (result.ok) experiences.set(entry.absolute, { ...entry, value: result.payload });
    else for (const error of result.errors) diagnostics.add(entry.file, jsonPathToPointer(error.path), error.code, '體驗設定的結構不正確');
  }
  return experiences;
}

function checkManifests(entries: readonly ProjectFile[], diagnostics: Diagnostics): Map<string, Loaded<ConnectorOperationManifestV1>> {
  const manifests = new Map<string, Loaded<ConnectorOperationManifestV1>>();
  for (const entry of entries) {
    const value = readJson(entry.absolute, entry.file, diagnostics);
    if (value === undefined) continue;
    const parsed = parseConnectorOperationManifestV1(value);
    if (!parsed.ok) {
      diagnostics.add(entry.file, '', 'MANIFEST_INVALID', 'Connector manifest 的結構不正確');
      continue;
    }
    if (!new OperationManifestRegistry([parsed.value]).isValid) {
      diagnostics.add(entry.file, '', 'MANIFEST_OPERATION_INVALID', 'operation 的 request profile、參數對應或回應抽取無法載入');
      continue;
    }
    const name = basename(entry.absolute);
    const existing = manifests.get(name);
    if (existing) diagnostics.add(entry.file, '', 'MANIFEST_DUPLICATE_NAME', `檔名與 ${existing.file} 相同`);
    else manifests.set(name, { ...entry, value: parsed.value });
  }
  return manifests;
}

function loadValid(entries: readonly ProjectFile[], schema: 'tool-definition' | 'provision-bundle' | 'deploy-profile', diagnostics: Diagnostics): Loaded<unknown>[] {
  const loaded: Loaded<unknown>[] = [];
  for (const entry of entries) {
    const value = readJson(entry.absolute, entry.file, diagnostics);
    if (value !== undefined && checkSchema(schema, value, entry.file, diagnostics)) loaded.push({ ...entry, value });
  }
  return loaded;
}

/** Core rule errors carry their code as the message (e.g. `CAPABILITY_PACK_INVALID`). */
export function errorCode(error: unknown, fallback: string): string {
  return error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : fallback;
}
