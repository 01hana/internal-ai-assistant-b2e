import { readFileSync } from 'node:fs';
import { parseAssistantExperiencePayload } from '../../src/assistant-experience/assistant-experience.parser';
import { AssistantExperienceService } from '../../src/assistant-experience/assistant-experience.service';
import { AvailableCapabilityService } from '../../src/capabilities/available-capability.service';
import type { HostIntegrationContext } from '../../src/host-integration/host-integration.types';
import type { RegisteredToolDefinition } from '../../src/tools/tool-registry.types';
import { createFeature011DirectHarness } from '../support/feature011-direct.fixture';

/**
 * A customer's experience configuration on its own Active Pack and Tool definitions (the company-x customer repo
 * example), with real catalog and availability services: opening, overview suggestions, follow-ups and choice
 * resolution all follow the actor's permission (SC-001: shown ⇔ runnable). Rewritten from the Shinmone experience test.
 */
const REPO = 'examples/customer-company-x';
const INVENTORY_READ = 'menu:COMPANY_X_INVENTORY:read';
const CAPABILITY = 'inventory.low-stock';

type ToolFile = Omit<RegisteredToolDefinition, 'id' | 'key' | 'active' | 'requiredPermissionScopes'> & { requiredPermissions: string[] };
const readJson = <T>(path: string): T => JSON.parse(readFileSync(`${REPO}/${path}`, 'utf8')) as T;

const host: HostIntegrationContext = Object.freeze({ customerId: 'company-x', integrationId: 'company-x-erp-assistant',
  hostApp: 'erp-portal', organizationId: 'org-synthetic', actorId: 'actor-synthetic', roles: Object.freeze([]),
  permissionScopes: Object.freeze([INVENTORY_READ]), requestId: 'req-company-x-experience' });

async function createService() {
  const { requiredPermissions, ...tool } = readJson<ToolFile>('tools/company-x.inventory.low-stock/1.0.0.json');
  const additionalTools = { [tool.name]: { customerId: 'company-x',
    tool: { ...tool, id: `fixture-${tool.name}`, key: tool.name, active: true, requiredPermissionScopes: requiredPermissions } } };
  const harness = await createFeature011DirectHarness([`${REPO}/capability-packs/company-x-erp-inventory/1.0.0.json`], { additionalTools });
  const parsed = parseAssistantExperiencePayload(readJson('assistant-experience/1.0.0.json'));
  if (!parsed.ok) throw new Error('company-x experience configuration invalid');
  const findActive = async (customerId: string, integrationId: string) =>
    customerId === parsed.payload.customerId && integrationId === parsed.payload.integrationId ? { payload: parsed.payload } : null;
  const available = new AvailableCapabilityService(harness.registry, { ...harness.tools, isExecutableReadOnly: () => true } as never);
  return new AssistantExperienceService({ findActive } as never, available);
}

const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);

describe('assistant experience on a customer Active Pack (company-x example)', () => {
  let service: AssistantExperienceService;
  beforeAll(async () => { service = await createService(); });

  it('opens with the configured greeting and Quick Replies', async () => {
    const opening = await service.buildOpening(host, { module: 'inventory' });
    expect(opening.greeting).toBe('你好，我可以協助查詢倉庫的低庫存品項。');
    expect(ids(opening.quickReplies)).toEqual(['overview', 'low-stock-north']);
  });

  it('offers nothing without the Tool permission', async () => {
    const noPermission = { ...host, permissionScopes: [] };
    expect((await service.buildOpening(noPermission, { module: 'inventory' })).quickReplies).toEqual([]);
    expect(await service.buildCapabilityQuickReplies(noPermission)).toEqual([]);
    expect(await service.buildFollowUps(noPermission, CAPABILITY, { warehouse: 'north' })).toEqual([]);
  });

  it('suggests the capability questions after an overview', async () => {
    expect(ids(await service.buildCapabilityQuickReplies(host))).toEqual(['low-stock-north']);
  });

  it.each([
    ['north', ['follow-south']],
    ['south', []]
  ])('suggests follow-ups declared for warehouse %s', async (warehouse, expected) => {
    expect(ids(await service.buildFollowUps(host, CAPABILITY, { warehouse }))).toEqual(expected);
  });

  it('resolves every shown choice and refuses every choice without permission (SC-001)', async () => {
    const shown = [...ids((await service.buildOpening(host, { module: 'inventory' })).quickReplies),
      ...ids(await service.buildFollowUps(host, CAPABILITY, { warehouse: 'north' }))];
    expect(shown).toHaveLength(3);
    for (const choiceId of shown) expect(await service.resolveChoice(host, choiceId)).not.toBeNull();
    const noPermission = { ...host, permissionScopes: [] };
    for (const choiceId of shown) expect(await service.resolveChoice(noPermission, choiceId)).toBeNull();
  });
});
