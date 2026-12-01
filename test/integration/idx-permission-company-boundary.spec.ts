import { NotFoundException } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { IdxMenuDetailValidator } from '../../apps/identity-bridge/src/idx/menu-detail.validator';
import { IdxPermissionNormalizer } from '../../apps/identity-bridge/src/idx/permission-normalizer';
import { ScopeProjector } from '../../apps/identity-bridge/src/idx/scope-projector';
import { menu, response } from '../../apps/identity-bridge/test/fixtures/idx-semantic.vectors';
import { RiskLevel, ToolOperation } from '../../src/generated/prisma/enums';
import { HostIntegrationRequestFactory } from '../../src/host-integration/host-integration-request.factory';
import { createCustomerScopeFromIdentityContext } from '../../src/identity/customer-scope.factory';
import type { RequestIdentityContext } from '../../src/identity/identity-context.types';
import { ToolPermissionPrecheckService } from '../../src/permissions/tool-permission-precheck.service';

// IDX menu permission projection, Tool permission precheck and the host-context boundary with the fictional
// company-x customer repo example (rewritten from the Shinmone permission and company-gap test).
const TOOL_FILE = 'examples/customer-company-x/tools/company-x.inventory.low-stock/1.0.0.json';
const INVENTORY_READ = 'menu:COMPANY_X_INVENTORY:read';

function identity(scopes: string[]): RequestIdentityContext {
  return {
    customer: { customerId: 'company-x', integrationId: 'company-x-erp-assistant' },
    organization: { organizationId: 'synthetic-org' },
    hostApp: { hostApp: 'erp-portal' },
    actor: { actorId: 'synthetic-user', roles: [], permissionScopes: scopes },
    auth: { tokenId: 'synthetic-jti', gatewayIssuer: 'https://synthetic-gateway.test' },
    requestId: 'req-synthetic-trust'
  };
}

function resolvedTool() {
  const definition = JSON.parse(readFileSync(TOOL_FILE, 'utf8')) as Record<string, unknown> & {
    name: string; version: string; description: string; requiredPermissions: string[]; connectorKey: string; timeoutMs: number
  };
  return {
    tool: {
      id: 'company-x-inventory', key: definition.name, name: definition.name, version: definition.version,
      description: definition.description, operation: ToolOperation.read, riskLevel: RiskLevel.low, active: true,
      connectorKey: definition.connectorKey, timeoutMs: definition.timeoutMs, requiredPermissionScopes: definition.requiredPermissions,
      inputSchema: definition.inputSchema, outputSchema: definition.outputSchema, hasSideEffect: false,
      requiresConfirmation: false, requiresApproval: false
    }, requiredRoles: [], requiredPermissionScopes: []
  } as never;
}

describe('IDX permission and company trust boundary (production classes, company-x example)', () => {
  it('projects menu read from the presence of a native MenuDetail menu, not an explicit Read flag', () => {
    const validator = new IdxMenuDetailValidator();
    const normalizer = new IdxPermissionNormalizer();
    const projector = new ScopeProjector();
    const withMenu = validator.validate(response([menu({ MenuID: 'COMPANY_X_INVENTORY' })]));
    const withoutMenu = validator.validate(response([]));
    expect(projector.project(normalizer.normalize(withMenu))).toContain(INVENTORY_READ);
    expect(projector.project(normalizer.normalize(withoutMenu))).not.toContain(INVENTORY_READ);
  });

  it.each([
    [[], false],
    [['orders:read'], false],
    [[INVENTORY_READ], true]
  ])('prechecks the Tool\'s required menu scope before execution for scopes %j', async (scopes, allowed) => {
    const audit = { append: jest.fn(), appendCustomerToolEvent: jest.fn() };
    const context = identity(scopes);
    const result = await new ToolPermissionPrecheckService(audit as never).checkResolvedCustomerTool({
      requestId: context.requestId, sessionId: 'synthetic-session', messageId: 'synthetic-message',
      identityContext: context, customerScope: createCustomerScopeFromIdentityContext(context), resolvedTool: resolvedTool()
    });
    expect(result.allowed).toBe(allowed);
    if (!allowed) {
      expect(result.reason).toBe('missing_scope');
      expect(audit.appendCustomerToolEvent).toHaveBeenCalledTimes(1);
    }
  });

  it('rejects a mismatched Customer/integration/HostApp/organization at the host-context boundary', () => {
    const context = identity([INVENTORY_READ]);
    const expected = createCustomerScopeFromIdentityContext(context);
    const factory = new HostIntegrationRequestFactory();
    for (const mismatch of [
      { customerId: 'company-y' }, { integrationId: 'company-y-erp-assistant' },
      { hostApp: 'other-app' }, { organizationId: 'other-organization' }
    ]) {
      expect(() => factory.createHostContext(context, { ...expected, ...mismatch })).toThrow(NotFoundException);
    }
  });

  it('documents the current company-proof gap: CustomerScope has org ID but no category, code, or authorized-company set', () => {
    const scope = createCustomerScopeFromIdentityContext(identity([INVENTORY_READ]));
    expect(scope.organizationId).toBe('synthetic-org');
    expect(scope).not.toHaveProperty('companyCategory');
    expect(scope).not.toHaveProperty('companyCode');
    expect(scope).not.toHaveProperty('vendorCode');
    expect(scope).not.toHaveProperty('authorizedCompanies');
  });
});
