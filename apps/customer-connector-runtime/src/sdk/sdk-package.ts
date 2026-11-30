import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const CONNECTOR_SDK_PACKAGE_NAME = '@internal-ai-assistant/connector-sdk';

/** Version of the installed SDK, read from its own package.json (same answer from `src/` and `dist/src/`). */
export function connectorSdkVersion(start: string = __dirname): string {
  for (let directory = start; ; directory = dirname(directory)) {
    const manifest = join(directory, 'package.json');
    if (existsSync(manifest)) {
      const parsed = JSON.parse(readFileSync(manifest, 'utf8')) as { name?: unknown; version?: unknown };
      if (parsed.name === CONNECTOR_SDK_PACKAGE_NAME && typeof parsed.version === 'string') return parsed.version;
    }
    if (dirname(directory) === directory) throw new Error(`${CONNECTOR_SDK_PACKAGE_NAME} package.json not found`);
  }
}
