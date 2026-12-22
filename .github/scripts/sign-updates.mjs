import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const { GITHUB_REF_NAME: tag, GITHUB_REPOSITORY: repo, TAURI_SIGNING_PRIVATE_KEY: key } = process.env;
const { version } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
if (repo !== 'yuandaowang/GitTree') throw new Error('Updates can only be signed in yuandaowang/GitTree');
if (!key) throw new Error('Missing TAURI_SIGNING_PRIVATE_KEY');
if (tag !== `v${version}` || !/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`Expected stable release tag v${version}, received ${tag}`);
}

const dir = 'release-artifacts';
const files = readdirSync(dir, { recursive: true });
const platforms = {};
for (const [target, suffix] of Object.entries({
  'darwin-aarch64': 'aarch64.app.tar.gz',
  'darwin-x86_64': 'x64.app.tar.gz',
  'windows-x86_64-msi': 'x64_en-US.msi',
  'windows-x86_64-nsis': 'x64-setup.exe',
  'linux-x86_64-appimage': 'amd64.AppImage',
  'linux-x86_64-deb': 'amd64.deb',
})) {
  const name = `GitTree_${version}_${suffix}`;
  const matches = files.filter(file => basename(file) === name);
  if (matches.length !== 1) throw new Error(`Expected exactly one ${name}`);
  const path = join(dir, matches[0]);
  execFileSync('node_modules/.bin/tauri', ['signer', 'sign', '--app-version', version, path]);
  platforms[target] = {
    signature: readFileSync(`${path}.sig`, 'utf8').trim(),
    url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
  };
}
writeFileSync(join(dir, 'latest.json'), JSON.stringify({ version, platforms }, null, 2));
