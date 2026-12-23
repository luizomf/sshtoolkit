/** The generated key, sshd_config and client config against a real OpenSSH, in throwaway containers. */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createEmptyHost, generateFullConfig } from '../../src/lib/config-generator';
import { generateSshKey, type KeyType } from '../../src/lib/crypto';
import { generateSshdConfig } from '../../src/lib/sshd-generator';
import { getPreset, PRESETS, type PresetName } from '../../src/lib/sshd-options';

const run = promisify(execFile);
const ENGINE = process.env.ENGINE ?? 'podman';
const here = fileURLToPath(new URL('.', import.meta.url));
// One key type each, so all three get used.
const SERVERS: [base: string, key: KeyType][] = [
  ['ubuntu:24.04', 'ed25519'],
  ['debian:13', 'rsa-2048'],
  ['fedora:latest', 'rsa-4096'],
];

const names = Object.keys(PRESETS) as PresetName[];
const configs = {
  ...Object.fromEntries(names.map((name) => [name, getPreset(name)])),
  'password-and-key': { ...getPreset('balanced'), passwordAuthentication: true, pubkeyAuthentication: true },
  'password-only': { ...getPreset('balanced'), passwordAuthentication: true, pubkeyAuthentication: false },
};

let lab = '';
beforeAll(() => { lab = mkdtempSync(join(tmpdir(), 'sshd-lab-')); });
afterAll(() => rmSync(lab, { recursive: true, force: true }));

it.concurrent.each(SERVERS)('lets people in on %s with an %s key', async (base, keyType) => {
  const dir = mkdtempSync(join(lab, 'server-'));
  const { privateKey, publicKey, fingerprint } = await generateSshKey(keyType, 'lab');
  writeFileSync(join(dir, 'key'), privateKey, { mode: 0o600 });
  writeFileSync(join(dir, 'key.pub'), `${publicKey}\n`);
  writeFileSync(join(dir, 'fingerprint'), `${fingerprint}\n`);
  writeFileSync(join(dir, 'ssh_config'), `${generateFullConfig([{
    ...createEmptyHost(), host: 'lab', hostName: '127.0.0.1', user: 'student',
    identityFile: '~/.ssh/lab_key', identitiesOnly: 'yes', strictHostKeyChecking: 'accept-new',
  }])}\n`);
  for (const [name, config] of Object.entries(configs)) {
    // The port is the student's choice; here it only has to be the client's.
    writeFileSync(join(dir, `${name}.sshd_config`), generateSshdConfig({ ...config, port: 22, allowUsers: 'student' }));
  }

  const image = `sshtoolkit-lab-${base.replace(/\W/g, '-')}`;
  await run(ENGINE, ['build', '-t', image, '--build-arg', `BASE=docker.io/library/${base}`,
    '-f', join(here, 'Containerfile'), here], { maxBuffer: 2 ** 26 });
  const { stdout } = await run(ENGINE, ['run', '--rm', '-v', `${dir}:/lab:ro`, '-v', `${join(here, 'lab.sh')}:/lab.sh:ro`,
    image, 'timeout', '90', 'bash', '/lab.sh']);
  expect(stdout.trim().split('\n').sort()).toEqual([
    'balanced: key=yes password=no scp=yes',
    'fingerprint: right',
    'paranoid: key=yes password=no scp=yes',
    'password-and-key: key=yes password=yes scp=yes',
    'password-only: key=no password=yes scp=no',
    'permissive: key=yes password=no scp=yes',
  ]);
}, 300_000);
