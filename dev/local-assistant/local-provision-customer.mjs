// Writes the local customer repo's provisioning bundle (Customer, ToolDefinitions, Customer Tool policies) to the
// local database with deploy-kit's rules: identical versions are skipped and any difference is refused (raise the
// version instead). local-start runs it after migrations and the Backend build, before the Backend loads the packs.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import process from 'node:process';
import { loadBundle, toolConflicts, toolWrites } from '../../packages/deploy-kit/provision/provision-plan.mjs';
import { LocalAssistantError, ROOT } from './local-lib.mjs';
import { loadLocalCustomer } from './local-customer.mjs';

const require = createRequire(import.meta.url);

export async function provisionLocalCustomer(databaseUrl, customer = loadLocalCustomer()) {
  const bundle = loadBundle(customer.bundlePath);
  if (['customerId', 'integrationId', 'hostApp'].some((key) => bundle[key] !== customer.context[key])) {
    throw new LocalAssistantError('LOCAL_ENV_INVALID', 'The local provisioning bundle and deploy profile describe different contexts.');
  }
  const { createPrismaClient } = require(join(ROOT, 'dist/src/prisma/prisma-client.factory.js'));
  const db = createPrismaClient(databaseUrl);
  try {
    const existing = await db.toolDefinition.findMany({
      where: { name: { in: [...new Set(bundle.tools.map((tool) => tool.definition.name))] } },
      include: { customerPolicies: { where: { customerId: bundle.customerId } } }
    });
    const conflicts = toolConflicts(existing, bundle);
    if (conflicts.length > 0) throw new LocalAssistantError('LOCAL_ENV_INVALID', `Local Tool provisioning conflicts: ${conflicts.join('; ')}`);
    await db.customer.upsert({ where: { id: bundle.customerId }, update: {}, create: { id: bundle.customerId } });
    let written = 0;
    for (const write of toolWrites(existing, bundle)) {
      const { definition, policy } = write.entry;
      let stored = write.existing;
      if (write.createDefinition) {
        stored = await db.toolDefinition.create({ data: {
          name: definition.name, version: definition.version, description: definition.description, resource: definition.resource,
          operation: definition.operation, inputSchema: definition.inputSchema, outputSchema: definition.outputSchema,
          requiredPermissions: definition.requiredPermissions, riskLevel: definition.riskLevel, hasSideEffect: false,
          requiresConfirmation: false, requiresApproval: false, connectorKey: definition.connectorKey, timeoutMs: definition.timeoutMs,
          isActive: true
        } });
        written += 1;
      }
      if (write.createPolicy) {
        await db.customerToolPolicy.create({ data: { customerId: bundle.customerId, toolDefinitionId: stored.id, enabled: policy.enabled,
          requiredRoles: policy.requiredRoles, requiredPermissionScopes: policy.requiredPermissionScopes } });
        written += 1;
      }
    }
    return Object.freeze({ customerId: bundle.customerId, tools: bundle.tools.length, written });
  } finally {
    await db.$disconnect();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new LocalAssistantError('LOCAL_ENV_INVALID', 'DATABASE_URL is required.');
  const result = await provisionLocalCustomer(databaseUrl);
  process.stdout.write(`[PASS] Local customer ${result.customerId}: ${result.tools} Tools provisioned (${result.written} new rows)\n`);
}
