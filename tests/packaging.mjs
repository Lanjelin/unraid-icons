import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFile, cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const repository = fileURLToPath(new URL('../', import.meta.url));
const root = await mkdtemp(path.join(os.tmpdir(), 'unraid-icons-packaging-'));
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, encoding: 'utf8' });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || result.stdout);
}
try {
  await mkdir(path.join(root, 'tools'));
  for (const file of ['tools/build.mjs', 'source', 'README.md', 'LICENSE']) {
    await cp(path.join(repository, file), path.join(root, file), { recursive: true });
  }
  const assets = ['javascript/icons.js', 'styles/icons.css'];
  let previousTimes;
  for (const version of ['2026.12.08', '2026.12.08a', '2026.12.08b']) {
    await writeFile(path.join(root, 'CHANGELOG.md'), `### ${version}\n- Update fixture.\n`);
    for (const asset of assets) {
      await appendFile(path.join(root, 'source', asset), '\n/* Updated release fixture. */\n');
    }
    run(process.execPath, ['tools/build.mjs']);
    const packagePath = path.join(root, 'dist', `unraid-icons-${version}-noarch-1.txz`);
    const manifest = await readFile(path.join(root, 'dist/unraid-icons.plg'), 'utf8');
    const payload = await readFile(packagePath);
    const checksum = createHash('sha256').update(payload).digest('hex');
    assert.ok(manifest.includes(`<SHA256>${checksum}</SHA256>`), 'Package checksum must match the manifest');
    const installed = path.join(root, version);
    await mkdir(installed);
    run('tar', ['-xJf', packagePath, '-C', installed]);
    const times = [];
    for (const asset of assets) {
      const filename = path.join(installed, 'usr/local/emhttp/plugins/unraid-icons', asset);
      assert.deepEqual(await readFile(filename), await readFile(path.join(root, 'source', asset)));
      times.push((await stat(filename)).mtimeMs);
    }
    if (previousTimes) {
      times.forEach((time, index) => assert.ok(time > previousTimes[index], 'Same-day updates must invalidate Unraid autov() asset URLs'));
    }
    previousTimes = times;
    run(process.execPath, ['tools/build.mjs']);
    assert.deepEqual(await readFile(packagePath), payload, 'Rebuilding an unchanged release must remain deterministic');
  }
  console.log('Passed package checksums, installed assets, same-day update cache invalidation, and reproducible builds.');
} finally {
  await rm(root, { recursive: true, force: true });
}
