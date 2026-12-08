#!/usr/bin/env node
import { chmod, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const changelog = await readFile(path.join(root, 'CHANGELOG.md'), 'utf8');
const release = changelog.trimStart().match(/^### (\d{4}\.\d{2}\.\d{2}[a-z]?)[ \t]*(?:\r?\n|$)/);
if (!release) throw new Error('CHANGELOG.md must start with a release heading: ### YYYY.MM.DD (optional lowercase letter suffix).');
const version = release[1];
// Unraid's autov() uses filemtime: each release needs a distinct cache key.
const suffix = version.slice(10);
const seconds = suffix ? suffix.charCodeAt(0) - 96 : 0;
const timestamp = `${version.slice(0, 10).replaceAll('.', '-')}T00:00:${String(seconds).padStart(2, '0')}Z`;
const repository = 'https://github.com/lanjelin/unraid-icons';
const pluginURL = 'https://raw.githubusercontent.com/lanjelin/unraid-icons/main/dist/unraid-icons.plg';
const packageName = `unraid-icons-${version}-noarch-1.txz`;
const packagePath = `/boot/config/plugins/unraid-icons/${packageName}`;
const packageURL = `https://raw.githubusercontent.com/lanjelin/unraid-icons/main/dist/${packageName}`;
const staging = await mkdtemp(path.join(os.tmpdir(), 'unraid-icons-build-'));
let payload;
try {
  const plugin = path.join(staging, 'usr/local/emhttp/plugins/unraid-icons');
  await cp(path.join(root, 'source'), plugin, { recursive: true });
  await cp(path.join(root, 'README.md'), path.join(plugin, 'README-full.md'));
  await cp(path.join(root, 'LICENSE'), path.join(plugin, 'LICENSE'));
  await chmod(path.join(plugin, 'scripts/lifecycle'), 0o755);
  await mkdir(path.join(staging, 'install'));
  await writeFile(path.join(staging, 'install/slack-desc'), [
    'unraid-icons: unraid-icons (shared VM and Docker icon library)',
    'unraid-icons:',
    'unraid-icons: Browse, download, and manage icons from the Unraid WebGUI.',
    ...Array(8).fill('unraid-icons:'),
    '',
  ].join('\n'));
  const result = spawnSync('tar', ['--sort=name', `--mtime=${timestamp}`, '--owner=0', '--group=0', '--numeric-owner', '--mode=u+rwX,go+rX,go-w', '-cJf', '-', '-C', staging, 'install', 'usr'], { maxBuffer: 16 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.toString());
  payload = result.stdout;
} finally {
  await rm(staging, { recursive: true, force: true });
}
const checksum = createHash('sha256').update(payload).digest('hex');
const lifecycle = await readFile(path.join(root, 'source/scripts/lifecycle'), 'utf8');
const preflight = `#!/bin/bash
set -euo pipefail
php -r 'foreach (["curl", "gd", "dom", "simplexml"] as $extension) { if (!extension_loaded($extension)) { fwrite(STDERR, "unraid-icons requires PHP extension: $extension\\n"); exit(1); } }'
`;
const install = `#!/bin/bash
set -euo pipefail
/bin/bash /usr/local/emhttp/plugins/unraid-icons/scripts/lifecycle install
# Keep the verified current package for offline installation after reboot.
for package in /boot/config/plugins/unraid-icons/unraid-icons-*.txz; do
  [[ "$package" == "${packagePath}" ]] || rm -f -- "$package"
done
`;
const remove = lifecycle.replace('case "${1:-}" in', 'removepkg unraid-icons\n\ncase "remove" in');
const cdata = value => `<![CDATA[\n${value.replaceAll(']]>', ']]]]><![CDATA[>')}\n]]>`;
const manifest = `<?xml version="1.0"?>
<PLUGIN name="unraid-icons" author="Lanjelin" version="${version}" launch="Settings/Icons" icon="unraid-icons.png" pluginURL="${pluginURL}" support="${repository}/issues">
<CHANGES>${cdata(changelog)}</CHANGES>
<FILE Run="/bin/bash"><INLINE>${cdata(preflight)}</INLINE></FILE>
<FILE Name="${packagePath}" Run="upgradepkg --install-new">
<URL>${packageURL}</URL>
<SHA256>${checksum}</SHA256>
</FILE>
<FILE Run="/bin/bash"><INLINE>${cdata(install)}</INLINE></FILE>
<FILE Run="/bin/bash" Method="remove"><INLINE>${cdata(remove)}</INLINE></FILE>
</PLUGIN>
`;
await mkdir(path.join(root, 'dist'), { recursive: true });
await writeFile(path.join(root, 'dist', packageName), payload);
await writeFile(path.join(root, 'dist/unraid-icons.plg'), manifest);
console.log(`Built dist/unraid-icons.plg and dist/${packageName}; SHA256 ${checksum}`);
