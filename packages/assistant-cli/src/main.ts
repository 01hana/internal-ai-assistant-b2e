#!/usr/bin/env node
import process from 'node:process';
import { parseArgs } from 'node:util';
import { formatDiagnostic } from './diagnostics';
import { validateProject } from './validate';

const USAGE = `用法：assistant validate [目錄] [--json]

  目錄    客戶 repo 根目錄（含 assistant.config.json），預設為目前目錄
  --json  輸出機器可讀的結果（供 CI 使用）

結束代碼：0 通過、1 有錯誤、2 用法錯誤`;

async function main(argv: readonly string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({ args: [...argv], allowPositionals: true, options: { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}\n`);
    return 2;
  }
  const [command, directory = '.', ...extra] = parsed.positionals;
  if (parsed.values.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  if (command !== 'validate' || extra.length > 0) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const report = await validateProject(directory);
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (report.ok) {
    const summary = Object.entries(report.files).filter(([, count]) => count > 0).map(([category, count]) => `${category} ${count}`).join('、');
    process.stdout.write(`assistant validate：通過（${summary}）\n`);
  } else {
    for (const diagnostic of report.diagnostics) process.stdout.write(`${formatDiagnostic(diagnostic)}\n`);
    process.stdout.write(`assistant validate：${report.diagnostics.length} 個錯誤\n`);
  }
  return report.ok ? 0 : 1;
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error: unknown) => {
  process.stderr.write(`assistant validate 執行失敗：${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 2;
});
