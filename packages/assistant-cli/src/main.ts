#!/usr/bin/env node
import process from 'node:process';
import { parseArgs } from 'node:util';
import { formatDiagnostic } from './diagnostics';
import { lockProject, validateProject } from './validate';

const USAGE = `用法：assistant validate [目錄] [--json]
      assistant lock [目錄] [--json]

  validate  檢查客戶 repo 的設定（含 Tool 定義是否與 tools/tools.lock.json 一致）
  lock      把尚未鎖定的 Tool 定義加入 tools/tools.lock.json；已鎖定的項目永不改寫
  目錄      客戶 repo 根目錄（含 assistant.config.json），預設為目前目錄
  --json    輸出機器可讀的結果（供 CI 使用）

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
  if ((command !== 'validate' && command !== 'lock') || extra.length > 0) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (command === 'lock') {
    const result = lockProject(directory);
    if (parsed.values.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return result.ok ? 0 : 1;
    }
    for (const diagnostic of result.diagnostics) process.stdout.write(`${formatDiagnostic(diagnostic)}\n`);
    if (result.invalid) process.stdout.write(`${result.file} 的格式不正確，沒有寫入\n`);
    for (const id of result.added) process.stdout.write(`已鎖定 ${id}\n`);
    for (const id of result.changed) process.stdout.write(`${id} 的內容與鎖定時不同（未改寫）；修改 Tool 定義請建立新的版本\n`);
    process.stdout.write(`assistant lock：新增 ${result.added.length} 項${result.changed.length > 0 ? `，${result.changed.length} 項內容已變更` : ''}\n`);
    return result.ok ? 0 : 1;
  }
  const report = await validateProject(directory);
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (report.ok) {
    for (const warning of report.warnings) process.stdout.write(`警告 ${formatDiagnostic(warning)}\n`);
    const summary = Object.entries(report.files).filter(([, count]) => count > 0).map(([category, count]) => `${category} ${count}`).join('、');
    process.stdout.write(`assistant validate：通過（${summary}）${report.warnings.length > 0 ? `，${report.warnings.length} 個警告` : ''}\n`);
  } else {
    for (const warning of report.warnings) process.stdout.write(`警告 ${formatDiagnostic(warning)}\n`);
    for (const diagnostic of report.diagnostics) process.stdout.write(`${formatDiagnostic(diagnostic)}\n`);
    process.stdout.write(`assistant validate：${report.diagnostics.length} 個錯誤\n`);
  }
  return report.ok ? 0 : 1;
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error: unknown) => {
  process.stderr.write(`assistant validate 執行失敗：${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 2;
});
