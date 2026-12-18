#!/usr/bin/env node
// `npm run local:start`: runs local-start.mjs and keeps a copy of everything it prints in .local-state/local-start.txt,
// so a failed start can be read afterwards without rerunning it. Output still appears in the terminal as it happens;
// the exit code is local-start.mjs's own. The file holds what the terminal shows (never secrets: local-start.mjs prints
// status lines and names only).
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const LOG = join(ROOT, '.local-state/local-start.txt');
mkdirSync(dirname(LOG), { recursive: true, mode: 0o700 });
const log = createWriteStream(LOG, { mode: 0o600 });
log.write(`# npm run local:start ${new Date().toISOString()}\n`);

// stdin stays the terminal: local-start.mjs may ask for sudo to update its /etc/hosts block.
const child = spawn(process.execPath, [join(ROOT, 'dev/local-assistant/local-start.mjs'), ...process.argv.slice(2)],
  { cwd: ROOT, stdio: ['inherit', 'pipe', 'pipe'] });
child.stdout.on('data', (chunk) => { process.stdout.write(chunk); log.write(chunk); });
child.stderr.on('data', (chunk) => { process.stderr.write(chunk); log.write(chunk); });
child.on('close', (code, signal) => {
  log.end(() => {
    process.stdout.write(`（完整輸出已存到 .local-state/local-start.txt）\n`);
    process.exit(code ?? (signal ? 1 : 0));
  });
});
for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => child.kill(name));
