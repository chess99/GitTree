import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

test('signs final release files with the app version and rejects missing installers', {
  skip: process.platform === 'win32', // The publishing job runs on Ubuntu.
}, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'gittree-sign-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  symlinkSync(resolve('node_modules'), join(cwd, 'node_modules'));
  mkdirSync(join(cwd, 'src-tauri'));
  writeFileSync(join(cwd, 'src-tauri/tauri.conf.json'), '{"version":"1.2.3"}');
  const dir = join(cwd, 'release-artifacts');
  mkdirSync(dir);
  const key = join(cwd, 'test.key');
  execFileSync('node_modules/.bin/tauri', ['signer', 'generate', '--ci', '-p', '', '-w', key]);
  const env = {
    ...process.env,
    GITHUB_REF_NAME: 'v1.2.3',
    GITHUB_REPOSITORY: 'yuandaowang/GitTree',
    TAURI_SIGNING_PRIVATE_KEY: readFileSync(key, 'utf8'),
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '',
  };
  const run = () => execFileSync(process.execPath, [resolve('.github/scripts/sign-updates.mjs')], {
    cwd, env, stdio: 'pipe',
  });
  assert.throws(run, /Expected exactly one/);
  const packages = {
    'darwin-aarch64': 'aarch64.app.tar.gz',
    'darwin-x86_64': 'x64.app.tar.gz',
    'windows-x86_64-msi': 'x64_en-US.msi',
    'windows-x86_64-nsis': 'x64-setup.exe',
    'linux-x86_64-appimage': 'amd64.AppImage',
    'linux-x86_64-deb': 'amd64.deb',
  };
  for (const suffix of Object.values(packages)) writeFileSync(join(dir, 'GitTree_1.2.3_' + suffix), suffix);
  run();
  const manifest = JSON.parse(readFileSync(join(dir, 'latest.json'), 'utf8'));
  assert.equal(manifest.version, '1.2.3');
  for (const [target, suffix] of Object.entries(packages)) {
    const { url, signature } = manifest.platforms[target];
    assert.equal(url, 'https://github.com/yuandaowang/GitTree/releases/download/v1.2.3/GitTree_1.2.3_' + suffix);
    assert.match(Buffer.from(signature, 'base64').toString(), /version:1\.2\.3/);
  }
  env.GITHUB_REF_NAME = 'v1.2.4';
  assert.throws(run, /Expected stable release tag v1\.2\.3, received v1\.2\.4/);
});
