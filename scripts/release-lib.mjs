// Pure steps of scripts/release.mjs: version checks, package and lock version updates, CHANGELOG sections.

// The grammar from semver.org (strict: no leading "v", no leading zeros).
const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+([0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*))?$/;
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'];

export const CHANGELOG_DRAFT_MARKER = '<!-- 草稿：檢查內容（特別是破壞相容的變更），改成給客戶看的說法後刪除這一行 -->';
const CHANGELOG_GROUPS = [['feat', '新增'], ['fix', '修正'], ['perf', '其他'], ['refactor', '其他']];
const CONVENTIONAL = /^(?<type>[a-z]+)(?:\((?<scope>[^)]+)\))?(?<breaking>!)?: (?<subject>.+)$/;
export const CHANGELOG_HEADER = '# CHANGELOG\n\n產品版本採嚴格 semver，所有 npm 套件與映像共用同一個版本號（相容性規則見 `compatibility.md`）。\n每一版的段落由 `node scripts/release.mjs prepare <version>` 建立。\n';

export function assertVersion(version) {
  if (typeof version !== 'string' || !SEMVER.test(version)) throw new Error(`版本號不是嚴格 semver：${version}`);
  return version;
}

/** Sets the product version on one package and on its references to the other product packages (except `file:`). */
export function bumpManifest(manifest, productNames, version) {
  const next = { ...manifest, version };
  for (const field of DEPENDENCY_FIELDS) {
    if (!manifest[field]) continue;
    next[field] = Object.fromEntries(Object.entries(manifest[field]).map(([name, spec]) =>
      [name, productNames.includes(name) && !String(spec).startsWith('file:') ? `^${version}` : spec]));
  }
  return next;
}

/** The same change inside a package-lock.json (v2/v3): entries of the product packages and their references. */
export function bumpLock(lock, productNames, version) {
  const bumpEntry = (entry) => {
    const next = productNames.includes(entry.name) ? { ...entry, version } : { ...entry };
    for (const field of DEPENDENCY_FIELDS) {
      if (!entry[field]) continue;
      next[field] = Object.fromEntries(Object.entries(entry[field]).map(([name, spec]) =>
        [name, productNames.includes(name) && !String(spec).startsWith('file:') ? `^${version}` : spec]));
    }
    return next;
  };
  return {
    ...lock,
    ...(productNames.includes(lock.name) ? { version } : {}),
    packages: Object.fromEntries(Object.entries(lock.packages ?? {}).map(([path, entry]) => [path, bumpEntry(entry)]))
  };
}

/**
 * A CHANGELOG draft from Conventional Commit subjects since the previous release: breaking changes first, then
 * 新增 (feat), 修正 (fix), 其他 (perf, refactor). docs/test/chore/ci/style/build commits are left out.
 * @param commits [{ subject, body }]
 */
export function draftChangelogBody(commits) {
  const breaking = [];
  const groups = new Map();
  for (const { subject, body = '' } of commits) {
    const match = CONVENTIONAL.exec(subject.trim());
    if (!match) continue;
    const { type, scope, subject: text } = match.groups;
    const line = `- ${scope ? `${scope}：` : ''}${text}`;
    if (match.groups.breaking || /^BREAKING[ -]CHANGE:/m.test(body)) breaking.push(line);
    const heading = CHANGELOG_GROUPS.find(([name]) => name === type)?.[1];
    if (heading && !breaking.includes(line)) groups.set(heading, [...(groups.get(heading) ?? []), line]);
  }
  const sections = [];
  if (breaking.length) sections.push(['破壞相容', breaking]);
  for (const heading of [...new Set(CHANGELOG_GROUPS.map(([, name]) => name))]) {
    if (groups.has(heading)) sections.push([heading, groups.get(heading)]);
  }
  const content = sections.map(([heading, lines]) => `### ${heading}\n\n${lines.join('\n')}`).join('\n\n');
  return `${CHANGELOG_DRAFT_MARKER}\n\n${content || '- （上一版之後沒有 feat／fix／perf／refactor commit，請自行描述本版變更）'}`;
}

/** Adds `## <version> — <date>` with `body` under the header; refuses a version that already has a section. */
export function addChangelogSection(text, version, date, body = draftChangelogBody([])) {
  const current = text && text.startsWith('# CHANGELOG') ? text : `${CHANGELOG_HEADER}${text ? `\n${text}` : ''}`;
  if (changelogSection(current, version) !== null) throw new Error(`CHANGELOG 已有 ${version} 的段落`);
  const firstSection = current.search(/^## /m);
  const section = `## ${version} — ${date}\n\n${body}\n\n`;
  return firstSection < 0 ? `${current.trimEnd()}\n\n${section}` : `${current.slice(0, firstSection)}${section}${current.slice(firstSection)}`;
}

/** The body of the `## <version>` section, or null. */
export function changelogSection(text, version) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => line === `## ${version}` || line.startsWith(`## ${version} `));
  if (start < 0) return null;
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return lines.slice(start + 1, end < 0 ? undefined : end).join('\n').trim();
}

/** A section is ready to release when it exists, has content, and the draft marker was removed after review. */
export function changelogReady(text, version) {
  const body = changelogSection(text, version);
  return Boolean(body) && !body.includes(CHANGELOG_DRAFT_MARKER);
}

/** The file name `npm pack` gives a scoped package: `@scope/name` → `scope-name-<version>.tgz`. */
export function packFileName(name, version) {
  return `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`;
}
