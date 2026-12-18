import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { RiskLevel, ToolOperation } from '../../generated/prisma/enums';
import { ConnectorExecuteResult } from '../../connectors/connector-adapter.interface';
import { DataAdapterRegistry } from '../../connectors/data-adapter-registry.service';
import { AdapterResultProjectorService } from '../../connectors/adapter-result-projector.service';
import { ToolPermissionPrecheckService } from '../../permissions/tool-permission-precheck.service';
import { ToolRegistryService } from '../../tools/tool-registry.service';
import { RegisteredToolDefinition } from '../../tools/tool-registry.types';
import { getPageEntityRef, getPresentationFieldPaths, getVisibleColumns } from '../page-context/page-context.mapper';
import { PageEntityRef } from '../page-context/page-context.types';
import { AssistantReadonlyRuntimeInput, AssistantReadonlyRuntimeResult } from './runtime.types';
import { ToolCallService } from './tool-call.service';
import { QueryScopeValidationService } from '../../query-scope/query-scope-validation.service';
import { NARROWABLE_TOOL_FAILURE } from '../answer/assistant-guidance';

@Injectable()
export class AssistantReadonlyRuntimeService {
  // Codes only (never arguments or data), so a failed Tool call can be traced by its request id.
  private readonly logger = new Logger('AssistantReadonlyRuntime');
  constructor(
    private readonly toolRegistry: ToolRegistryService,
    private readonly permissionPrecheck: ToolPermissionPrecheckService,
    private readonly toolCallService: ToolCallService,
    private readonly resultProjector: AdapterResultProjectorService,
    private readonly dataAdapterRegistry: DataAdapterRegistry,
    private readonly queryScopeValidation: QueryScopeValidationService
  ) {}

  async execute(input: AssistantReadonlyRuntimeInput): Promise<AssistantReadonlyRuntimeResult> {
    this.assertExecutionPlanParentConsistency(input);

    const entityRef = getPageEntityRef(input.pageContext);
    const visibleFields = getVisibleColumns(input.pageContext);
    const candidate = firstPlannedCandidate(input.executionPlan.candidateTools);
    const toolName = candidate.key;
    const pinnedVersion = typeof candidate.version === 'string' ? candidate.version : undefined;
    if (!toolName || !pinnedVersion) {
      return { toolName, toolVersion: pinnedVersion ?? 'unknown', toolLifecycle: 'failed', riskLevel: RiskLevel.high,
        entityRef, visibleFields, deniedReason: 'tool_contract_mismatch' };
    }
    const toolResolution = await this.toolRegistry.resolveExactToolForCustomer(toolName, pinnedVersion, input.customerScope.customerId);
    const resolvedTool = toolResolution.resolved;

    if (!resolvedTool) {
      if (toolResolution.deniedReason !== 'customer_policy_denied') {
        return { toolName, toolVersion: pinnedVersion, toolLifecycle: 'failed', riskLevel: RiskLevel.high,
          entityRef, visibleFields, deniedReason: 'tool_contract_mismatch' };
      }
      await this.permissionPrecheck.recordRuntimeCustomerToolDenied({
        customerScope: input.customerScope,
        requestId: input.requestId,
        sessionId: input.sessionId,
        messageId: input.responseMessageId,
        toolName,
        operation: ToolOperation.read,
        deniedReason: toolResolution.deniedReason ?? 'tool_not_registered'
      });
      const { toolCall } = await this.toolCallService.blockToolCall({
        customerScope: input.customerScope,
        requestId: input.requestId,
        sessionId: input.sessionId,
        messageId: input.responseMessageId,
        identityContext: input.identityContext,
        toolName,
        toolVersion: pinnedVersion,
        riskLevel: RiskLevel.high,
        entityId: entityRef.entityId,
        visibleFields,
        deniedReason: toolResolution.deniedReason ?? 'tool_not_registered'
      });

      return {
        toolName,
        toolVersion: pinnedVersion,
        toolCallId: toolCall.id,
        toolLifecycle: 'blocked',
        riskLevel: RiskLevel.high,
        entityRef,
        visibleFields,
        deniedReason: toolResolution.deniedReason ?? 'tool_not_registered'
      };
    }

    const tool = resolvedTool.tool;
    if (tool.key !== toolName || tool.version !== pinnedVersion || !tool.active || !this.toolRegistry.isExecutableReadOnly(tool)) {
      return { toolName, toolVersion: pinnedVersion, toolLifecycle: 'failed', riskLevel: RiskLevel.high,
        entityRef, visibleFields, deniedReason: 'tool_contract_mismatch' };
    }

    const permission = await this.permissionPrecheck.checkResolvedCustomerTool({
      requestId: input.requestId,
      sessionId: input.sessionId,
      messageId: input.responseMessageId,
      identityContext: input.identityContext,
      customerScope: input.customerScope,
      resolvedTool
    });

    if (!permission.allowed) {
      const { toolCall } = await this.toolCallService.blockToolCall({
        customerScope: input.customerScope,
        requestId: input.requestId,
        sessionId: input.sessionId,
        messageId: input.responseMessageId,
        identityContext: input.identityContext,
        toolName: tool.key,
        toolVersion: tool.version,
        riskLevel: tool.riskLevel,
        entityId: entityRef.entityId,
        visibleFields,
        deniedReason: permission.reason ?? 'missing_scope'
      });

      return {
        toolName: tool.key,
        toolVersion: tool.version,
        toolCallId: toolCall.id,
        toolLifecycle: 'blocked',
        riskLevel: tool.riskLevel,
        entityRef,
        visibleFields,
        deniedReason: permission.reason
      };
    }

    if (!this.toolRegistry.isExecutableReadOnly(tool)) {
      await this.permissionPrecheck.recordRuntimeCustomerToolDenied({
        customerScope: input.customerScope,
        requestId: input.requestId,
        sessionId: input.sessionId,
        messageId: input.responseMessageId,
        toolName: tool.key,
        operation: tool.operation,
        deniedReason: 'operation_denied'
      });
      const { toolCall } = await this.toolCallService.blockToolCall({
        customerScope: input.customerScope,
        requestId: input.requestId,
        sessionId: input.sessionId,
        messageId: input.responseMessageId,
        identityContext: input.identityContext,
        toolName: tool.key,
        toolVersion: tool.version,
        riskLevel: tool.riskLevel,
        entityId: entityRef.entityId,
        visibleFields,
        deniedReason: 'operation_denied'
      });
      return {
        toolName: tool.key,
        toolVersion: tool.version,
        toolCallId: toolCall.id,
        toolLifecycle: 'blocked',
        riskLevel: tool.riskLevel,
        entityRef,
        visibleFields,
        deniedReason: 'operation_denied'
      };
    }

    const validation = this.toolRegistry.validateNamedOperation(tool, candidate);
    if (!validation.valid) {
      return {
        toolName: tool.key,
        toolVersion: tool.version,
        toolLifecycle: 'failed',
        riskLevel: tool.riskLevel,
        entityRef,
        visibleFields,
        deniedReason: 'tool_contract_mismatch'
      };
    }

    const scopeDecision = await this.queryScopeValidation.evaluate({
      customerScope: input.customerScope, identityContext: input.identityContext,
      integrationId: input.hostIntegrationContext.integrationId, hostApp: input.hostIntegrationContext.hostApp,
      requestId: input.requestId, sessionId: input.sessionId, sourceMessageId: input.sourceMessageId,
      capabilityKey: typeof candidate.capabilityKey === 'string' ? candidate.capabilityKey : undefined,
      bindingId: typeof candidate.bindingId === 'string' ? candidate.bindingId : undefined,
      toolKey: tool.key, toolVersion: tool.version
    });
    if (scopeDecision.outcome !== 'ALLOW' && scopeDecision.outcome !== 'NOT_APPLICABLE') {
      return { toolName: tool.key, toolVersion: tool.version, toolLifecycle: 'blocked',
        riskLevel: tool.riskLevel, entityRef, visibleFields,
        deniedReason: scopeDecision.outcome === 'CLARIFY' ? 'query_scope_clarification_required' : 'query_scope_denied' };
    }

    const startedAt = Date.now();
    const { toolCall: startedToolCall } = await this.toolCallService.startToolCall({
      customerScope: input.customerScope,
      requestId: input.requestId,
      sessionId: input.sessionId,
      messageId: input.responseMessageId,
      identityContext: input.identityContext,
      toolName: tool.key,
      toolVersion: tool.version,
      riskLevel: tool.riskLevel,
      entityId: entityRef.entityId,
      visibleFields,
      safeInputSummary: validation.safeInputSummary
    });
    let selectedAdapter;
    try {
      selectedAdapter = await this.dataAdapterRegistry.select({
        host: input.hostIntegrationContext,
        tool,
        operation: validation.operation
      });
    } catch {
      return this.failStartedToolCall({
        input,
        tool,
        toolCallId: startedToolCall.id,
        entityRef,
        visibleFields,
        connectorStatus: 'failed',
        errorCode: 'DATA_ADAPTER_UNAVAILABLE',
        durationMs: Math.max(1, Date.now() - startedAt)
      });
    }

    let connectorResult: ConnectorExecuteResult;
    const invoke = () => executeWithTrustedTimeout(
      () => selectedAdapter.execute({
        requestId: input.requestId,
        organizationId: input.hostIntegrationContext.organizationId,
        actorId: input.hostIntegrationContext.actorId,
        toolKey: tool.key,
        arguments: validation.operation.arguments,
        host: input.hostIntegrationContext,
        operation: validation.operation,
        transientConnectorContext: input.transientConnectorContext
      }),
      tool.timeoutMs
    );
    try {
      // Feature 019 stability: a read that failed for a passing reason (timeout, Connector or upstream unavailable) is
      // tried once more while the Tool's time budget has not been used up. Each invocation is signed anew.
      try {
        connectorResult = await invoke();
      } catch (error) {
        if (Date.now() - startedAt >= tool.timeoutMs) throw error;
        connectorResult = await invoke();
      }
      if (isTransientConnectorFailure(connectorResult) && Date.now() - startedAt < tool.timeoutMs) {
        connectorResult = await invoke();
      }
    } catch {
      this.logger.warn(`tool_call_failed requestId=${input.requestId} tool=${tool.key}@${tool.version} cause=THROWN_OR_TIMEOUT`);
      return this.failStartedToolCall({
        input,
        tool,
        toolCallId: startedToolCall.id,
        entityRef,
        visibleFields,
        connectorStatus: 'failed',
        errorCode: 'TOOL_EXECUTION_FAILED',
        durationMs: Math.max(1, Date.now() - startedAt)
      });
    }
    const durationMs = Math.max(1, Date.now() - startedAt);

    if (connectorResult.status !== 'succeeded' || !connectorResult.data) {
      const cause = typeof connectorResult.error?.code === 'string' && /^[A-Z0-9_]{2,64}$/.test(connectorResult.error.code)
        ? connectorResult.error.code : connectorResult.status;
      this.logger.warn(`tool_call_failed requestId=${input.requestId} tool=${tool.key}@${tool.version} cause=${cause}`);
      return this.failStartedToolCall({
        input,
        tool,
        toolCallId: startedToolCall.id,
        entityRef,
        visibleFields,
        connectorStatus: connectorResult.status,
        errorCode: toSafeConnectorErrorCode(connectorResult, selectedAdapter.key),
        durationMs
      });
    }

    let projection;
    try {
      projection = this.resultProjector.project({
        tool,
        resultPolicy: this.toolRegistry.resolveResultPolicy(tool),
        rawResult: connectorResult.data,
        permissionScopes: input.hostIntegrationContext.permissionScopes,
        presentationFieldPaths: getPresentationFieldPaths(input.pageContext)
      });
    } catch {
      return this.failStartedToolCall({
        input,
        tool,
        toolCallId: startedToolCall.id,
        entityRef,
        visibleFields,
        connectorStatus: connectorResult.status,
        errorCode: 'ADAPTER_RESULT_PROJECTION_FAILED',
        durationMs
      });
    }
    if (!projection.projected) {
      return this.failStartedToolCall({
        input,
        tool,
        toolCallId: startedToolCall.id,
        entityRef,
        visibleFields,
        connectorStatus: connectorResult.status,
        errorCode: projection.errorCode,
        durationMs
      });
    }
    let completedToolCall;
    try {
      ({ toolCall: completedToolCall } = await this.toolCallService.completeToolCall({
        customerScope: input.customerScope,
        requestId: input.requestId,
        sessionId: input.sessionId,
        messageId: input.responseMessageId,
        identityContext: input.identityContext,
        toolCallId: startedToolCall.id,
        toolName: tool.key,
        toolVersion: tool.version,
        riskLevel: tool.riskLevel,
        visibleFields,
        projectedResult: projection.result,
        durationMs
      }));
    } catch {
      return this.failStartedToolCall({
        input,
        tool,
        toolCallId: startedToolCall.id,
        entityRef,
        visibleFields,
        connectorStatus: connectorResult.status,
        errorCode: 'ADAPTER_RESULT_PROJECTION_FAILED',
        durationMs
      });
    }

    return {
      toolName: tool.key,
      toolVersion: tool.version,
      toolCallId: completedToolCall.id,
      toolLifecycle: 'completed',
      riskLevel: tool.riskLevel,
      entityRef,
      visibleFields,
      projectedResult: projection.result,
      connectorStatus: connectorResult.status,
      durationMs
    };
  }

  private async failStartedToolCall(input: {
    readonly input: AssistantReadonlyRuntimeInput;
    readonly tool: RegisteredToolDefinition;
    readonly toolCallId: string;
    readonly entityRef: PageEntityRef;
    readonly visibleFields: string[];
    readonly connectorStatus: ConnectorExecuteResult['status'];
    readonly errorCode: string;
    readonly durationMs: number;
  }): Promise<AssistantReadonlyRuntimeResult> {
    const { toolCall } = await this.toolCallService.failToolCall({
      customerScope: input.input.customerScope,
      requestId: input.input.requestId,
      sessionId: input.input.sessionId,
      messageId: input.input.responseMessageId,
      identityContext: input.input.identityContext,
      toolCallId: input.toolCallId,
      toolName: input.tool.key,
      toolVersion: input.tool.version,
      riskLevel: input.tool.riskLevel,
      errorCode: input.errorCode,
      durationMs: input.durationMs
    });

    return {
      toolName: input.tool.key,
      toolVersion: input.tool.version,
      toolCallId: toolCall.id,
      toolLifecycle: 'failed',
      riskLevel: input.tool.riskLevel,
      entityRef: input.entityRef,
      visibleFields: input.visibleFields,
      connectorStatus: input.connectorStatus,
      connectorErrorCode: input.errorCode,
      durationMs: input.durationMs
    };
  }

  private assertExecutionPlanParentConsistency(input: AssistantReadonlyRuntimeInput): void {
    if (
      input.executionPlan.customerId !== input.customerScope.customerId ||
      input.executionPlan.sessionId !== input.sessionId ||
      input.executionPlan.messageId !== input.sourceMessageId
    ) {
      throw new NotFoundException({
        error: 'NOT_FOUND',
        message: 'Assistant runtime context not found.'
      });
    }
  }
}

/** Failures that may pass on their own; any other failure (permission, request, response shape) is final. */
const TRANSIENT_CONNECTOR_ERRORS: ReadonlySet<string> = new Set([
  'CONNECTOR_TIMEOUT', 'CONNECTOR_UNAVAILABLE', 'CONNECTOR_UPSTREAM_FAILED', 'CONNECTOR_BINDING_BUSY'
]);

function isTransientConnectorFailure(result: ConnectorExecuteResult): boolean {
  return result.status === 'failed' && typeof result.error?.code === 'string' && TRANSIENT_CONNECTOR_ERRORS.has(result.error.code);
}

function toSafeConnectorErrorCode(result: ConnectorExecuteResult, adapterKey: string): string {
  if (result.error?.code === 'NOT_FOUND' || result.error?.code === NARROWABLE_TOOL_FAILURE) return result.error.code;
  if (adapterKey === 'mock' && result.error?.code === 'CONNECTOR_UNAVAILABLE') return result.error.code;
  if (result.status === 'permission_denied' || result.status === 'requires_approval') return result.status;
  return 'TOOL_EXECUTION_FAILED';
}

const ADAPTER_EXECUTION_TIMEOUT = Symbol('ADAPTER_EXECUTION_TIMEOUT');

function executeWithTrustedTimeout<T>(execute: () => Promise<T>, timeoutMs: number): Promise<T> {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    return Promise.reject(ADAPTER_EXECUTION_TIMEOUT);
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(ADAPTER_EXECUTION_TIMEOUT);
    }, timeoutMs);

    Promise.resolve()
      .then(execute)
      .then(
        (result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(result);
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(error);
        }
      );
  });
}

function firstPlannedCandidate(candidateTools: Prisma.JsonValue): Record<string, unknown> & { key: string } {
  if (!Array.isArray(candidateTools) || candidateTools.length === 0) {
    return { key: '', arguments: {}, reason: 'missing candidate' };
  }

  const tool = candidateTools[0];
  if (tool && typeof tool === 'object' && 'key' in tool && typeof tool.key === 'string') {
    return tool as Record<string, unknown> & { key: string };
  }

  return { key: '', arguments: {}, reason: 'invalid candidate' };
}
