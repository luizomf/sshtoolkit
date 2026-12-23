import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { generateApplyScript } from '../sshd-generator';

// Runs the real script against a fake server: only the paths under /etc and /run
// change, and sshd, systemctl, id and date are stubs first in PATH.
let dir: string;
const OLD = 'Port 22\n';

function stub(name: string, body: string): void {
  writeFileSync(join(dir, 'bin', name), `#!/bin/bash\n${body}\n`);
  chmodSync(join(dir, 'bin', name), 0o755);
}

function run(candidate: string, { env = {}, input = '' } = {}) {
  writeFileSync(join(dir, 'sshd_config'), candidate);
  const script = generateApplyScript()
    .replaceAll('/etc/ssh/sshd_config', join(dir, 'live'))
    .replaceAll('/run', join(dir, 'run'))
    .replace('casa=$(eval echo "~$usuario")', `casa=${dir}/home`);
  const result = spawnSync('bash', ['-c', script], {
    cwd: dir,
    input,
    encoding: 'utf8',
    env: { PATH: `${dir}/bin:${process.env.PATH}`, SUDO_USER: 'ana', ...env },
  });
  return {
    status: result.status,
    output: result.stdout + result.stderr,
    live: readFileSync(join(dir, 'live'), 'utf8'),
    calls: readFileSync(join(dir, 'calls'), 'utf8'),
  };
}

const effective = (values = {}) =>
  Object.entries({ port: 22, permitrootlogin: 'no', passwordauthentication: 'no', ...values })
    .map(([key, value]) => `echo '${key} ${value}'`)
    .join('\n');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'apply-sshd-'));
  spawnSync('mkdir', ['-p', join(dir, 'bin'), join(dir, 'run'), join(dir, 'home/.ssh')]);
  writeFileSync(join(dir, 'live'), OLD);
  writeFileSync(join(dir, 'calls'), '');
  writeFileSync(join(dir, 'home/.ssh/authorized_keys'), 'ssh-ed25519 AAAA ana\n');
  stub('id', 'echo 0');
  stub('sshd', `[ "$1" = -T ] || exit 0\n${effective()}`);
  stub('systemctl', `echo "$*" >> ${dir}/calls; [ "$1" != is-active ]`);
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('apply-sshd.sh', () => {
  it('applies a valid file, keeps a copy and restarts the service', () => {
    const { status, live, calls, output } = run('Port 2222\n');
    expect(status, output).toBe(0);
    expect(live).toBe('Port 2222\n');
    expect(calls).toContain('restart ssh.service');
    const [copy] = readdirSync(dir).filter((name) => name.startsWith('live.bak-'));
    expect(readFileSync(join(dir, copy), 'utf8')).toBe(OLD);
  });

  it('leaves the server alone when sshd rejects the file', () => {
    stub('sshd', 'echo "Bad configuration option" >&2; exit 255');
    const { status, live, calls } = run('Bogus yes\n');
    expect(status).toBe(1);
    expect(live).toBe(OLD);
    expect(calls).toBe('');
  });

  it('puts the old file back when the service does not start', () => {
    stub('systemctl', `echo "$*" >> ${dir}/calls; [ "$1" != restart ] && [ "$1" != is-active ]`);
    const { status, live, output } = run('Port 2222\n');
    expect(status).toBe(1);
    expect(live).toBe(OLD);
    expect(output).toContain('A configuração anterior voltou');
  });

  it('restarts the socket on Ubuntu, where it owns the port', () => {
    stub('systemctl', `echo "$*" >> ${dir}/calls`);
    expect(run('Port 2222\n').calls).toContain('start ssh.socket');
  });

  it('asks first when the user has no key and passwords are off', () => {
    rmSync(join(dir, 'home/.ssh/authorized_keys'));
    expect(run('Port 22\n')).toMatchObject({ status: 1, live: OLD });
    expect(run('Port 2222\n', { input: 'sim\n' })).toMatchObject({ status: 0, live: 'Port 2222\n' });
  });

  it('asks first when root would lock root out', () => {
    expect(run('Port 2222\n', { env: { SUDO_USER: 'root' } })).toMatchObject({ status: 1, live: OLD });
  });

  it('reads the CamelCase names newer OpenSSH prints', () => {
    stub('sshd', "[ \"$1\" = -T ] || exit 0\necho 'Port 2222'; echo 'PermitRootLogin no'; echo 'PasswordAuthentication no'");
    expect(run('Port 2222\n').status).toBe(0);
  });

  it('stops when it cannot tell what the file does', () => {
    stub('sshd', 'exit 0');
    expect(run('Port 2222\n')).toMatchObject({ status: 1, live: OLD });
  });
});
