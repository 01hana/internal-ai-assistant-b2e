import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { PrismaClient } from '../../src/generated/prisma/client';
import type { RegisteredToolDefinition } from '../../src/tools/tool-registry.types';

/**
 * The fictional company-x customer repo example (examples/customer-company-x), read from its own files so core
 * tests exercise exactly what a customer following the example would deliver.
 */
export const EXAMPLE_CUSTOMER_REPO = resolve('examples/customer-company-x');
export const EXAMPLE_ENVIRONMENT = 'demo';

type DeployProfile = Readonly<{
  context: Readonly<{ customerId: string; integrationId: string; hostApp: string; connectorInstanceId: string }>;
  connector: Readonly<{
    key: string; operations: readonly Readonly<{ key: string; version: string }>[]; centralServiceProfileKey: string;
    binding: Readonly<{ providerKey: string }>; credentialProfiles: readonly Record<string, string>[]; manifestFiles: readonly string[];
    upstreams: readonly Readonly<{ upstreamServiceRef: string; basePath: string }>[];
  }>;
  core: Readonly<{ capabilityPacks: readonly Readonly<{ source: string }>[]; assistantExperience: string }>;
}>;

type Bundle = Readonly<{
  customerId: string;
  tools: readonly Readonly<{ definition: string; policy: Readonly<{ enabled: boolean; requiredRoles: string[]; requiredPermissionScopes: string[] }> }>[];
}>;

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

export const exampleProfile = (): DeployProfile =>
  readJson<DeployProfile>(resolve(EXAMPLE_CUSTOMER_REPO, 'deploy', EXAMPLE_ENVIRONMENT, 'deploy-profile.json'));

/** Customer, integration and HostApp of the example's deploy profile. */
export function exampleContext() {
  return exampleProfile().context;
}

/** Absolute paths of the example's Active Packs. */
export function examplePackPaths(): string[] {
  return exampleProfile().core.capabilityPacks.map((pack) => resolve(EXAMPLE_CUSTOMER_REPO, pack.source));
}

/** The example connector's manifests, from the repository (the image copies them next to the integration). */
export function exampleManifestPaths(): string[] {
  const profile = exampleProfile();
  return profile.connector.manifestFiles.map((file) => resolve(EXAMPLE_CUSTOMER_REPO, 'connector', 'manifests', file.split('/').at(-1)!));
}

/** The example's provisioned Tool definitions as registry entries (customer policy: the Tool's own permissions). */
export function exampleTools(): RegisteredToolDefinition[] {
  const bundlePath = resolve(EXAMPLE_CUSTOMER_REPO, 'provision', `${EXAMPLE_ENVIRONMENT}.json`);
  return readJson<Bundle>(bundlePath).tools.map((entry) => {
    const { requiredPermissions, ...tool } = readJson<Omit<RegisteredToolDefinition, 'id' | 'key' | 'active' | 'requiredPermissionScopes'> &
      { requiredPermissions: string[] }>(resolve(dirname(bundlePath), entry.definition));
    return { ...tool, id: `example-${tool.name}`, key: tool.name, active: true, requiredPermissionScopes: requiredPermissions };
  });
}

/** `additionalTools` for the Feature 011 direct harness: every example Tool, owned by the example customer. */
export function exampleAdditionalTools(): Record<string, { customerId: string; tool: RegisteredToolDefinition }> {
  const { customerId } = exampleContext();
  return Object.fromEntries(exampleTools().map((tool) => [tool.key, { customerId, tool }]));
}

/** Writes the example's provisioning bundle to a Core database the way deploy-kit's provision.mjs does. */
export async function provisionExampleCustomer(prisma: PrismaClient): Promise<void> {
  const bundlePath = resolve(EXAMPLE_CUSTOMER_REPO, 'provision', `${EXAMPLE_ENVIRONMENT}.json`);
  const bundle = readJson<Bundle>(bundlePath);
  await prisma.customer.upsert({ where: { id: bundle.customerId }, update: {}, create: { id: bundle.customerId } });
  for (const entry of bundle.tools) {
    const tool = readJson<Record<string, unknown> & { name: string; version: string }>(resolve(dirname(bundlePath), entry.definition));
    const definition = await prisma.toolDefinition.create({ data: {
      name: tool.name, version: tool.version, description: tool.description as string, resource: tool.resource as string,
      operation: 'read', inputSchema: tool.inputSchema as object, outputSchema: tool.outputSchema as object,
      requiredPermissions: tool.requiredPermissions as string[], riskLevel: tool.riskLevel as 'low',
      hasSideEffect: false, requiresConfirmation: false, requiresApproval: false,
      connectorKey: tool.connectorKey as string, timeoutMs: tool.timeoutMs as number, isActive: true
    } });
    await prisma.customerToolPolicy.create({ data: { customerId: bundle.customerId, toolDefinitionId: definition.id, ...entry.policy } });
  }
}

/** Central adapter binding (ASSISTANT_PRODUCTIZED_ADAPTER_BINDINGS_JSON) for the example's Connector. */
export function exampleAdapterBinding() {
  const { context, connector } = exampleProfile();
  return { version: '1', active: true, customerId: context.customerId, integrationId: context.integrationId, hostApp: context.hostApp,
    connectorKey: connector.key, connectorInstanceId: context.connectorInstanceId,
    operations: connector.operations.map(({ key, version }) => ({ key, version })) };
}

/** Central Connector deployment (ASSISTANT_CONNECTOR_DEPLOYMENTS_JSON) for the example's Connector. */
export function exampleConnectorDeployment(invocationUri: string) {
  const { context, connector } = exampleProfile();
  return { version: '1', customerId: context.customerId, integrationId: context.integrationId, hostApp: context.hostApp,
    connectorKey: connector.key, connectorInstanceId: context.connectorInstanceId, active: true, invocationUri,
    serviceAuthProfileKey: connector.centralServiceProfileKey, destinationPolicy: { mode: 'public_only', allowedCidrs: [] },
    maxRequestBytes: 16_384, maxResponseBytes: 16_384, maxTransportMs: 4_500 };
}
