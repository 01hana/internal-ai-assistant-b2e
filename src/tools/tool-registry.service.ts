import { Injectable } from '@nestjs/common';
import type { ToolDefinition } from '../generated/prisma/client';
import { ToolOperation } from '../generated/prisma/enums';
import { CustomerScope } from '../identity/customer-scope.types';
import { PrismaService } from '../prisma/prisma.service';
import { CustomerToolPolicyService } from './customer-tool-policy.service';
import {
  CustomerToolRegistryResolveResult,
  NamedOperationValidationResult,
  RegisteredToolDefinition,
  ToolJsonSchema,
  ToolRegistryResolveResult,
  ToolResultPermissionMask,
  ToolResultPolicyResolution,
  ToolResultPolicyV1,
  ToolValidationResult
} from './tool-registry.types';
import {
  MAX_ARGUMENT_BYTES,
  MAX_ARGUMENT_DEPTH,
  MAX_ARGUMENT_STRING_LENGTH,
  MAX_ARRAY_ITEMS,
  isRecord,
  normalizeToolJsonSchema,
  validateNamedToolOperation
} from './tool-operation-validation';

const RESULT_POLICY_KEY = 'x-assistant-result-policy';
const SAFE_FIELD_PATH = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/;
const PROHIBITED_PATH_SEGMENTS = new Set(['__proto__', 'prototype', 'constructor']);

@Injectable()
export class ToolRegistryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly customerToolPolicy: CustomerToolPolicyService
  ) {}

  async listTools(): Promise<RegisteredToolDefinition[]> {
    const tools = await this.prisma.db.toolDefinition.findMany({
      orderBy: [{ name: 'asc' }, { version: 'asc' }]
    });

    return tools.map((tool) => normalizeToolDefinition(tool));
  }

  async getExecutableTool(toolKey: string): Promise<RegisteredToolDefinition | undefined> {
    const result = await this.resolveExecutableTool(toolKey);
    return result.tool;
  }

  async resolveRegisteredTool(toolKey: string): Promise<ToolRegistryResolveResult> {
    const tool = await this.findLatestTool(toolKey);

    if (!tool) {
      return { deniedReason: 'tool_not_registered' };
    }

    if (!tool.isActive) {
      return { deniedReason: 'tool_inactive' };
    }

    return {
      tool: normalizeToolDefinition(tool)
    };
  }

  async resolveExecutableTool(toolKey: string): Promise<ToolRegistryResolveResult> {
    const tool = await this.findLatestTool(toolKey);

    if (!tool) {
      return { deniedReason: 'tool_not_registered' };
    }

    if (!tool.isActive) {
      return { deniedReason: 'tool_inactive' };
    }

    if (tool.operation !== ToolOperation.read || tool.hasSideEffect) {
      return { deniedReason: 'operation_denied' };
    }

    return {
      tool: normalizeToolDefinition(tool)
    };
  }

  async resolveExactExecutableTool(toolKey: string, version: string): Promise<ToolRegistryResolveResult> {
    const tool = await this.prisma.db.toolDefinition.findUnique({
      where: { name_version: { name: toolKey, version } }
    });

    if (!tool) return { deniedReason: 'tool_not_registered' };
    if (!tool.isActive) return { deniedReason: 'tool_inactive' };
    if (tool.operation !== ToolOperation.read || tool.hasSideEffect) return { deniedReason: 'operation_denied' };
    return { tool: normalizeToolDefinition(tool) };
  }

  async listDiscoverableToolsForCustomer(customerScope: Readonly<Pick<CustomerScope, 'customerId'>>): Promise<RegisteredToolDefinition[]> {
    const tools = await this.prisma.db.toolDefinition.findMany({
      where: { isActive: true, operation: ToolOperation.read, hasSideEffect: false },
      orderBy: [{ name: 'asc' }, { version: 'asc' }]
    });
    const allowed: RegisteredToolDefinition[] = [];
    for (const tool of tools) {
      if (!tool.isActive || tool.operation !== ToolOperation.read || tool.hasSideEffect) continue;
      try {
        const policy = await this.customerToolPolicy.resolve({
          customerId: customerScope.customerId,
          toolDefinitionId: tool.id
        });
        if (policy.allowed) allowed.push(normalizeToolDefinition(tool));
      } catch {
        // Discovery catalog failures are deny-by-default.
      }
    }
    return allowed;
  }

  async listDiscoveryCatalogForCustomer(
    customerScope: Readonly<Pick<CustomerScope, 'customerId'>>
  ): Promise<Readonly<{
    allowed: readonly RegisteredToolDefinition[];
    explicitlyDenied: readonly RegisteredToolDefinition[];
  }>> {
    const tools = await this.prisma.db.toolDefinition.findMany({
      where: { isActive: true, operation: ToolOperation.read, hasSideEffect: false },
      orderBy: [{ name: 'asc' }, { version: 'asc' }]
    });
    const allowed: RegisteredToolDefinition[] = [];
    const explicitlyDenied: RegisteredToolDefinition[] = [];

    for (const tool of tools) {
      if (!tool.isActive || tool.operation !== ToolOperation.read || tool.hasSideEffect) continue;
      try {
        const policy = await this.prisma.db.customerToolPolicy.findUnique({
          where: {
            customerId_toolDefinitionId: {
              customerId: customerScope.customerId,
              toolDefinitionId: tool.id
            }
          }
        });
        if (!policy) continue;
        (policy.enabled ? allowed : explicitlyDenied).push(normalizeToolDefinition(tool));
      } catch {
        // Discovery catalog failures are deny-by-default and reveal no tool match.
      }
    }

    return Object.freeze({
      allowed: Object.freeze(allowed),
      explicitlyDenied: Object.freeze(explicitlyDenied)
    });
  }

  async resolveToolForCustomer(toolKey: string, customerScope: CustomerScope): Promise<CustomerToolRegistryResolveResult> {
    const global = await this.resolveRegisteredTool(toolKey);
    if (!global.tool) {
      return { deniedReason: global.deniedReason };
    }

    const policy = await this.customerToolPolicy.resolve({
      customerId: customerScope.customerId,
      toolDefinitionId: global.tool.id
    });
    if (!policy.allowed) {
      return { deniedReason: 'customer_policy_denied' };
    }

    return {
      resolved: {
        tool: global.tool,
        requiredRoles: Object.freeze([...policy.policy.requiredRoles]),
        requiredPermissionScopes: Object.freeze([...policy.policy.requiredPermissionScopes])
      }
    };
  }

  async resolveExactToolForCustomer(toolKey: string, version: string, customerId: string): Promise<CustomerToolRegistryResolveResult> {
    const global = await this.resolveExactExecutableTool(toolKey, version);
    if (!global.tool) return { deniedReason: global.deniedReason };

    const policy = await this.customerToolPolicy.resolve({ customerId, toolDefinitionId: global.tool.id });
    if (!policy.allowed) return { deniedReason: 'customer_policy_denied' };

    return {
      resolved: {
        tool: global.tool,
        requiredRoles: Object.freeze([...policy.policy.requiredRoles]),
        requiredPermissionScopes: Object.freeze([...policy.policy.requiredPermissionScopes])
      }
    };
  }

  isExecutableReadOnly(tool: RegisteredToolDefinition): boolean {
    return tool.operation === ToolOperation.read && !tool.hasSideEffect;
  }

  private findLatestTool(toolKey: string) {
    return this.prisma.db.toolDefinition.findFirst({
      where: {
        name: toolKey
      },
      orderBy: {
        updatedAt: 'desc'
      }
    });
  }

  validateInput(tool: RegisteredToolDefinition, input: Record<string, unknown>): ToolValidationResult {
    return validateRequiredStringFields(tool.inputSchema, input);
  }

  validateNamedOperation(tool: RegisteredToolDefinition, candidate: unknown): NamedOperationValidationResult {
    return validateNamedToolOperation(tool, candidate);
  }

  validateOutput(tool: RegisteredToolDefinition, output: Record<string, unknown>): ToolValidationResult {
    return validateRequiredFields(tool.outputSchema, output);
  }

  resolveResultPolicy(tool: RegisteredToolDefinition): ToolResultPolicyResolution {
    const extension = tool.outputSchema[RESULT_POLICY_KEY];
    if (extension === undefined) {
      return { allowed: false, reason: 'missing_result_policy' };
    }
    if (!isRecord(extension)) {
      return { allowed: false, reason: 'invalid_result_policy' };
    }
    if (extension.version !== '1') {
      return {
        allowed: false,
        reason: typeof extension.version === 'string' ? 'unsupported_result_policy_version' : 'invalid_result_policy'
      };
    }

    const policy = parseResultPolicyV1(tool.outputSchema, extension);
    return policy
      ? { allowed: true, policy }
      : { allowed: false, reason: 'invalid_result_policy' };
  }
}

function normalizeToolDefinition(tool: ToolDefinition): RegisteredToolDefinition {
  return {
    id: tool.id,
    key: tool.name,
    name: tool.name,
    version: tool.version,
    description: tool.description,
    operation: tool.operation,
    riskLevel: tool.riskLevel,
    active: tool.isActive,
    connectorKey: tool.connectorKey,
    timeoutMs: tool.timeoutMs,
    requiredPermissionScopes: [...tool.requiredPermissions],
    inputSchema: normalizeToolJsonSchema(tool.inputSchema),
    outputSchema: normalizeToolJsonSchema(tool.outputSchema),
    hasSideEffect: tool.hasSideEffect,
    requiresConfirmation: tool.requiresConfirmation,
    requiresApproval: tool.requiresApproval
  };
}


function validateRequiredStringFields(schema: ToolJsonSchema, value: Record<string, unknown>): ToolValidationResult {
  const missingField = schema.required.find((field) => typeof value[field] !== 'string' || String(value[field]).trim().length === 0);

  if (missingField) {
    return {
      valid: false,
      deniedReason: 'schema_invalid',
      schemaErrorReason: `missing_required_${missingField}`
    };
  }

  return { valid: true };
}

function validateRequiredFields(schema: ToolJsonSchema, value: Record<string, unknown>): ToolValidationResult {
  const missingField = schema.required.find((field) => value[field] === undefined || value[field] === null);

  if (missingField) {
    return {
      valid: false,
      deniedReason: 'schema_invalid',
      schemaErrorReason: `missing_required_${missingField}`
    };
  }

  return { valid: true };
}

function parseResultPolicyV1(outputSchema: ToolJsonSchema, value: Record<string, unknown>): ToolResultPolicyV1 | undefined {
  const allowedFieldPaths = parseUniqueFieldPaths(value.allowedFieldPaths, outputSchema);
  const deniedFieldPaths = parseUniqueFieldPaths(value.deniedFieldPaths, outputSchema, true);
  const evidenceSafeProvenanceFields = parseUniqueFieldPaths(value.evidenceSafeProvenanceFields, outputSchema, true);
  const permissionMasks = parsePermissionMasks(value.permissionMasks, outputSchema);
  const limits = parseResultPolicyLimits(value.limits);

  if (!allowedFieldPaths || allowedFieldPaths.length === 0 || !deniedFieldPaths || !evidenceSafeProvenanceFields || !permissionMasks || !limits) {
    return undefined;
  }
  const allowed = new Set(allowedFieldPaths);
  if (!evidenceSafeProvenanceFields.every((fieldPath) => allowed.has(fieldPath))) {
    return undefined;
  }

  return Object.freeze({
    version: '1',
    allowedFieldPaths,
    deniedFieldPaths,
    permissionMasks,
    limits,
    evidenceSafeProvenanceFields
  });
}

function parseUniqueFieldPaths(
  value: unknown,
  outputSchema: ToolJsonSchema,
  allowEmpty = false
): readonly string[] | undefined {
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) {
    return undefined;
  }
  if (!value.every((entry): entry is string => typeof entry === 'string' && isDeclaredSafeFieldPath(entry, outputSchema))) {
    return undefined;
  }
  if (new Set(value).size !== value.length) {
    return undefined;
  }
  return Object.freeze([...value]);
}

function isDeclaredSafeFieldPath(fieldPath: string, outputSchema: ToolJsonSchema): boolean {
  if (!SAFE_FIELD_PATH.test(fieldPath) || fieldPath.split('.').some((segment) => PROHIBITED_PATH_SEGMENTS.has(segment))) {
    return false;
  }

  let schema: unknown = outputSchema;
  for (const segment of fieldPath.split('.')) {
    if (!isRecord(schema) || !isRecord(schema.properties) || !Object.prototype.hasOwnProperty.call(schema.properties, segment)) {
      return false;
    }
    schema = schema.properties[segment];
  }
  return true;
}

function parsePermissionMasks(value: unknown, outputSchema: ToolJsonSchema): readonly ToolResultPermissionMask[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const masks: ToolResultPermissionMask[] = [];
  const paths = new Set<string>();
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.fieldPath !== 'string' ||
      !isDeclaredSafeFieldPath(entry.fieldPath, outputSchema) ||
      paths.has(entry.fieldPath) ||
      (entry.action !== 'omit' && entry.action !== 'redact') ||
      !Array.isArray(entry.requiredPermissionScopes) ||
      !entry.requiredPermissionScopes.every((scope): scope is string => typeof scope === 'string' && scope.trim().length > 0) ||
      new Set(entry.requiredPermissionScopes).size !== entry.requiredPermissionScopes.length
    ) {
      return undefined;
    }
    paths.add(entry.fieldPath);
    masks.push(
      Object.freeze({
        fieldPath: entry.fieldPath,
        requiredPermissionScopes: Object.freeze([...entry.requiredPermissionScopes]),
        action: entry.action
      })
    );
  }
  return Object.freeze(masks);
}

function parseResultPolicyLimits(value: unknown): ToolResultPolicyV1['limits'] | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const limits = {
    maxDepth: value.maxDepth,
    maxItems: value.maxItems,
    maxStringLength: value.maxStringLength,
    maxTotalBytes: value.maxTotalBytes
  };
  if (
    !isPositiveIntegerAtMost(limits.maxDepth, MAX_ARGUMENT_DEPTH) ||
    !isPositiveIntegerAtMost(limits.maxItems, MAX_ARRAY_ITEMS) ||
    !isPositiveIntegerAtMost(limits.maxStringLength, MAX_ARGUMENT_STRING_LENGTH) ||
    !isPositiveIntegerAtMost(limits.maxTotalBytes, MAX_ARGUMENT_BYTES)
  ) {
    return undefined;
  }
  return Object.freeze(limits) as ToolResultPolicyV1['limits'];
}

function isPositiveIntegerAtMost(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= maximum;
}
