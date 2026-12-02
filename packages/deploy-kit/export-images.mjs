#!/usr/bin/env node
// Exports one release as the image tar that `deploy.sh load|upgrade` takes, for hosts that cannot reach the
// registry: pulls the product images of <version>, tags them with the names compose.yaml uses, adds the customer's
// Connector image (built locally from the Connector Runtime base image), and writes the tar and its .sha256.
//
//   assistant-export-images <version> <connector-image-repository> [out-dir]
//     e.g. assistant-export-images 1.0.0 assistant-company-x-runtime ./delivery
//   Needs Docker and `docker login ghcr.io` with read:packages. The tar uses DEMO_IMAGE_TAG=<version>.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const REGISTRY = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'registry.json'), 'utf8')).images;
const TAG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;
const REPOSITORY = /^[a-z0-9]+(?:[._/-][a-z0-9]+)*$/;

/** The image references of one delivery: product image → deploy name, plus the customer's Connector image. */
export function exportPlan(version, connectorRepository) {
  if (!TAG.test(version)) throw new Error(`版本不是合法的 image tag：${version}`);
  if (!REPOSITORY.test(connectorRepository)) throw new Error(`Connector 映像名稱不合法：${connectorRepository}`);
  const products = REGISTRY.products.filter((image) => image.deployName).map((image) => ({
    source: `${REGISTRY.registry}/${image.name}:${version}`,
    target: `${image.deployName}:${version}${image.deployTagSuffix}`
  }));
  return { products, connector: `${connectorRepository}:${version}${REGISTRY.connectorTagSuffix}`, platform: REGISTRY.platform };
}

function docker(args) {
  const result = spawnSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  if (result.status !== 0) throw new Error(`docker ${args[0]} 失敗：${args.slice(1).join(' ')}`);
  return result.stdout.trim();
}

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function main([version, connectorRepository, outDir = '.']) {
  if (!version || !connectorRepository) {
    process.stderr.write('用法：assistant-export-images <version> <connector-image-repository> [out-dir]\n');
    return 2;
  }
  const plan = exportPlan(version, connectorRepository);
  for (const { source, target } of plan.products) {
    docker(['pull', '--platform', plan.platform, source]);
    docker(['tag', source, target]);
  }
  const references = [...plan.products.map(({ target }) => target), plan.connector];
  for (const reference of references) {
    const platform = docker(['image', 'inspect', reference, '--format', '{{.Os}}/{{.Architecture}}']);
    if (platform !== plan.platform) throw new Error(`${reference} 的平台是 ${platform}，需要 ${plan.platform}`);
  }
  mkdirSync(resolve(outDir), { recursive: true });
  const tar = resolve(outDir, `assistant-backend-${version}.tar`);
  docker(['save', '-o', tar, ...references]);
  writeFileSync(`${tar}.sha256`, `${await sha256(tar)}  ${basename(tar)}\n`);
  process.stdout.write(`✓ ${tar}\n✓ ${tar}.sha256\n下一步：上傳兩個檔案到主機，執行 deploy.sh load（或 upgrade），compose.env 的 DEMO_IMAGE_TAG=${version}\n`);
  return 0;
}

// Run as a command (also through the npm bin link), not when imported by tests.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    process.stderr.write(`✗ ${error.message}\n`);
    process.exitCode = 1;
  });
}
