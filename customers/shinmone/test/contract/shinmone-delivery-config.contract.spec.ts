import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import Ajv from 'ajv';

const ROOT = 'customers/shinmone';
const SCHEMAS = 'packages/assistant-cli/schemas';
const readJson = <T = Record<string, unknown>>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const ajv = new Ajv({ allErrors: true, strict: true });
const validator = (name: string) => ajv.compile(readJson(join(SCHEMAS, name)));
const errors = (validate: ReturnType<typeof validator>, value: unknown) => (validate(value) ? [] : validate.errors);

type ToolDefinition = { name: string; version: string } & Record<string, unknown>;
type Bundle = { customerId: string; integrationId: string; hostApp: string; tools: Array<{ definition: string }> };
type Profile = {
  context: Record<string, string>;
  connector: { operations: Array<{ key: string; version: string }> };
  core: { capabilityPacks: Array<{ source: string }>; assistantExperience: string };
};

const toolFiles = readdirSync(join(ROOT, 'tools')).flatMap((name) =>
  readdirSync(join(ROOT, 'tools', name)).map((file) => join(ROOT, 'tools', name, file)));
const tools = toolFiles.map((file) => readJson<ToolDefinition>(file));
const bundle = readJson<Bundle>(join(ROOT, 'provision/demo.json'));
const profile = readJson<Profile>(join(ROOT, 'deploy/demo/deploy-profile.json'));

describe('Shinmone delivery configuration (tools, provisioning bundle, deploy profile)', () => {
  it('matches the published schemas', () => {
    const tool = validator('tool-definition.v1.schema.json');
    expect(tools.flatMap((definition) => errors(tool, definition) ?? [])).toEqual([]);
    expect(errors(validator('provision-bundle.v1.schema.json'), bundle)).toEqual([]);
    expect(errors(validator('deploy-profile.v1.schema.json'), profile)).toEqual([]);
  });

  it('stores each Tool at tools/<name>/<version>.json and bundles every one of them', () => {
    expect(toolFiles.map((file, index) => file.endsWith(`tools/${tools[index].name}/${tools[index].version}.json`))).not.toContain(false);
    expect(bundle.tools.map((entry) => entry.definition).sort())
      .toEqual(tools.map((tool) => `../tools/${tool.name}/${tool.version}.json`).sort());
  });

  it('describes the same Customer and Connector operations in the profile and the bundle', () => {
    for (const key of ['customerId', 'integrationId', 'hostApp'] as const) expect(profile.context[key]).toBe(bundle[key]);
    expect(profile.connector.operations.map((op) => `${op.key}@${op.version}`).sort())
      .toEqual(tools.map((tool) => `${tool.name}@${tool.version}`).sort());
  });

  it('points at Packs and an experience configuration that exist', () => {
    for (const source of [...profile.core.capabilityPacks.map((pack) => pack.source), profile.core.assistantExperience]) {
      expect(() => readFileSync(join(ROOT, source))).not.toThrow();
    }
  });

  it('keeps the staged test catalog in step with the Tool definitions (until the fixture moves with Shinmone)', () => {
    const catalog = readJson<{ tools: Array<ToolDefinition & { isActive: boolean }> }>(join(ROOT, 'test/fixtures/shinmone-kpistats-demo-tool-catalog.json'));
    const staged = catalog.tools.map(({ isActive: _staged, ...definition }) => definition);
    expect(staged.sort((a, b) => a.name.localeCompare(b.name))).toEqual([...tools].sort((a, b) => a.name.localeCompare(b.name)));
  });
});
