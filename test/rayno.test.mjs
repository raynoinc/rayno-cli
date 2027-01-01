import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createPrivateKey } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const script = fileURLToPath(new URL('../rayno', import.meta.url)).replaceAll('\\', '/');

/** A server with a fake `docker` that records its calls. */
function server(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rayno-menu-')).replaceAll('\\', '/');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(`${root}/bin`);
  mkdirSync(`${root}/opt`);
  writeFileSync(
    `${root}/bin/docker`,
    `#!/bin/sh
echo "$*" >>"$FAKE_LOG"
case "$*" in
  'compose version --short') echo "\${FAKE_COMPOSE:-2.29.1}" ;;
  *" obscure "*) echo OBSCURED ;;
  *"\${FAKE_FAIL:-no such call}"*) exit 1 ;;
  'image inspect '*) echo "\${FAKE_PORT:-}" ;;
esac
`,
  );
  // The registry answers only a request that carries the login from Docker's config.
  writeFileSync(
    `${root}/bin/curl`,
    `#!/bin/sh
read -r header
case "$header $*" in
  "Authorization: Basic b3A6dG9rZW4= "*"/token?"*"rayno-shop-api:pull"*) echo '{"token":"abc"}' ;;
  "Authorization: Bearer abc "*"/v2/raynoinc/rayno-shop-api/tags/list"*) echo '{"tags":["1.9.0","1.10.0","1.11.0-rc.1","latest"]}' ;;
  "Authorization: Basic b3A6dG9rZW4= "*"/token?"*":x/shop.site:pull"*) echo '{"token":"shop"}' ;;
  "Authorization: Bearer shop "*"/v2/x/shop.site/tags/list"*) echo '{"tags":["latest","sha-1","v1.9.0","v1.10.0"]}' ;;
  *) exit 22 ;;
esac
`,
  );
  writeFileSync(`${root}/bin/ss`, '#!/bin/sh\ncase "$*" in *":${FAKE_BUSY:-none}") echo LISTEN ;; esac\n');
  writeFileSync(`${root}/config.json`, '{\n\t"auths": {\n\t\t"ghcr.io": {\n\t\t\t"auth": "b3A6dG9rZW4="\n\t\t}\n\t}\n}');
  for (const name of ['docker', 'curl', 'ss']) chmodSync(`${root}/bin/${name}`, 0o755);
  const file = (name) => readFileSync(`${root}/opt/${name}`, 'utf8');
  return {
    file,
    write(name, text) {
      mkdirSync(path.dirname(`${root}/opt/${name}`), { recursive: true });
      writeFileSync(`${root}/opt/${name}`, text);
    },
    has: (name) => existsSync(`${root}/opt/${name}`),
    calls: () => (existsSync(`${root}/log`) ? readFileSync(`${root}/log`, 'utf8').trim().split('\n') : []),
    /** Opens the menu and types the given lines. */
    type(lines, env = {}) {
      const result = spawnSync(
        'bash',
        ['-c', 'PATH="$(cd "$FAKE_BIN" && pwd):$PATH"; source "$1"; menu', 'test', script],
        {
          input: `${lines.join('\n')}\n`,
          encoding: 'utf8',
          env: {
            ...process.env,
            FAKE_BIN: `${root}/bin`,
            FAKE_LOG: `${root}/log`,
            RAYNO_INSTALL_ROOT: `${root}/opt`,
            DOCKER_CONFIG: root,
            SSH_CLIENT: '203.0.113.7 5000 22',
            ...env,
          },
        },
      );
      return result.stdout + result.stderr;
    },
  };
}

// Custom install, brand, domain, edition 2 = shop, registry, version, address, ports, currency 2 = IRR, frontend (and its port).
const install = ({ brand = 'acme', address = '', frontend = '' } = {}) =>
  ['8', brand, 'example.com', '2', '', '0.1.0', address, '', '8443', '2', frontend, ...(frontend ? [''] : []), '', '0'];

test('a normal install asks for brand, domain and edition only', (t) => {
  const host = server(t);
  const output = host.type(['1', 'acme', 'example.com', '2', '', '0']);
  assert.match(output, /Started\. Finish setup/);
  assert.ok(!host.calls().includes('login ghcr.io'));
  const env = parseEnv(host.file('acme/.env'));
  // The newest release: not 1.9.0, and not the release candidate.
  assert.equal(env.RAYNO_VERSION, '1.10.0');
  assert.deepEqual([env.RAYNO_PROFILE, env.HTTP_PORT, env.HTTPS_PORT], ['shop', '80', '443']);
  assert.equal(parseEnv(host.file('acme/api.env')).RAYNO_COMMERCE_CURRENCY, 'IRT');
  assert.match(host.file('acme/Caddyfile'), /not remote_ip 203\.0\.113\.7\n/);
});

test('a normal install asks for what it cannot work out', (t) => {
  const host = server(t);
  host.type(['1', 'acme', 'example.com', '2', '1.2.3', '8080', '8443', '', '0'], { DOCKER_CONFIG: '/nowhere', FAKE_BUSY: '443' });
  const env = parseEnv(host.file('acme/.env'));
  assert.deepEqual([env.RAYNO_VERSION, env.HTTP_PORT, env.HTTPS_PORT], ['1.2.3', '8080', '8443']);
  assert.ok(host.calls().includes('login ghcr.io'));
});

test('writes the complete files of an installation', (t) => {
  const host = server(t);
  const output = host.type(install({ address: '1.2.3.4, 2001:db8::1', frontend: 'ghcr.io/x/y:1' }));
  assert.match(output, /Started\. Finish setup at https:\/\/dash\.example\.com/);
  const env = parseEnv(host.file('acme/.env'));
  const api = parseEnv(host.file('acme/api.env'));
  const secrets = {
    installationId: api.RAYNO_INSTALLATION_ID,
    postgresPassword: env.POSTGRES_PASSWORD,
    redisPassword: env.REDIS_PASSWORD,
    s3AccessKey: env.S3_ACCESS_KEY,
    s3SecretKey: env.S3_SECRET_KEY,
    mediaSigningSecret: api.RAYNO_MEDIA_SIGNING_SECRET,
    configMasterKey: api.RAYNO_CONFIG_SECRET_MASTER_KEY,
    cryptoKeys: api.RAYNO_AUTH_CRYPTO_KEYS,
    jwtPrivateKey: api.RAYNO_AUTH_JWT_PRIVATE_KEY_PEM.replaceAll('\n', '\\n'),
  };
  for (const [written, expected] of [
    ['.env', 'env.txt'], ['api.env', 'api-env.txt'], ['compose.yml', 'compose.yml'], ['Caddyfile', 'Caddyfile'], ['backup.sh', 'backup.sh'],
  ]) {
    let text = host.file(`acme/${written}`);
    for (const [name, value] of Object.entries(secrets)) text = text.replaceAll(value, `<${name}>`);
    assert.equal(text, readFileSync(new URL(`./expected/${expected}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n'), written);
  }

  assert.ok(createPrivateKey(secrets.jwtPrivateKey.replaceAll('\\n', '\n')));
  const [key] = JSON.parse(secrets.cryptoKeys);
  assert.equal(Buffer.from(key.aesKeyBase64, 'base64').length, 32);
  assert.equal(Buffer.from(key.pepperBase64, 'base64').length, 32);
  assert.equal(Buffer.from(secrets.configMasterKey, 'hex').length, 32);
  assert.equal(new Set(Object.values(secrets)).size, 9);
});

test('leaves out the frontend and the setup guard when they are not wanted', (t) => {
  const host = server(t);
  host.type(install({ brand: 'ab', address: 'any' }));
  assert.ok(!host.file('ab/compose.yml').includes('frontend:'));
  assert.ok(!host.file('ab/Caddyfile').includes('frontend:3000'));
  assert.ok(!host.file('ab/Caddyfile').includes('@setup'));
  // S3 bucket names need three characters.
  assert.equal(parseEnv(host.file('ab/api.env')).RAYNO_S3_BUCKET, 'ab-media');
});

test('asks again after an invalid answer', (t) => {
  const host = server(t);
  const answers = install();
  answers.splice(1, 1, 'example.com', 'acme');
  answers.splice(3, 1, 'example.com {', 'example.com');
  assert.equal(host.type(answers).match(/Not valid/g).length, 2);
  assert.ok(host.has('acme/.env'));
});

test('never overwrites an installation', (t) => {
  const host = server(t);
  host.type(install());
  const before = host.file('acme/.env');
  assert.match(host.type(['1', 'acme', '', '0']), /already holds an installation/);
  assert.equal(host.file('acme/.env'), before);
});

test('upgrade backs up first and changes only the version', (t) => {
  const host = server(t);
  host.type(install());
  const before = host.file('acme/.env');
  const earlier = host.calls().length;
  assert.match(host.type(['2', '0.2.0', '', '', '0']), /Was 0\.1\.0, now 0\.2\.0/);
  assert.equal(host.file('acme/.env'), before.replace('VERSION=0.1.0', 'VERSION=0.2.0'));
  assert.deepEqual(host.calls().slice(earlier).filter((call) => !/version|info/.test(call)), [
    'compose pull', 'compose run --rm backup now', 'compose up -d', 'compose ps -a --format {{.Service}}|{{.State}}|{{.Health}}|{{.ExitCode}}',
  ]);
});

test('upgrade takes the newest version on Enter, and does nothing when already there', (t) => {
  const host = server(t);
  host.type(install());
  assert.match(host.type(['2', '', '', '', '0']), /Was 0\.1\.0, now 1\.10\.0/);
  const earlier = host.calls().length;
  assert.match(host.type(['2', '', '', '0']), /Already on 1\.10\.0; nothing to do/);
  assert.ok(!host.calls().slice(earlier).some((call) => /pull|backup|up -d/.test(call)));
});

const shop = { frontend: 'ghcr.io/x/shop.site:v1.0.0' };

test('upgrade of the frontend takes its newest version and leaves Rayno alone', (t) => {
  const host = server(t);
  host.type(install(shop));
  const env = host.file('acme/.env');
  const compose = host.file('acme/compose.yml');
  const earlier = host.calls().length;
  assert.match(host.type(['2', '2', '', '', '0']), /Frontend was v1\.0\.0, now v1\.10\.0/);
  assert.equal(host.file('acme/.env'), env);
  assert.equal(host.file('acme/compose.yml'), compose.replace('shop.site:v1.0.0', 'shop.site:v1.10.0'));
  assert.deepEqual(host.calls().slice(earlier).filter((call) => !/version|info/.test(call)), [
    'pull ghcr.io/x/shop.site:v1.10.0', 'compose up -d --no-deps --wait --wait-timeout 120 frontend',
  ]);
  assert.match(host.type(['2', '2', '1.9.0', '', '0']), /now v1\.9\.0/);
  assert.match(host.type(['2', '1', '', '', '', '0']), /Was 0\.1\.0, now 1\.10\.0/);
});

test('a frontend that does not start goes back to the running version', (t) => {
  const host = server(t);
  host.type(install(shop));
  const compose = host.file('acme/compose.yml');
  assert.match(host.type(['2', '2', '', '', '0'], { FAKE_FAIL: '--wait-timeout 120' }), /not upgraded; it is on v1\.0\.0/);
  assert.equal(host.file('acme/compose.yml'), compose);
  assert.equal(host.calls().at(-1), 'compose up -d --no-deps frontend');
  assert.match(host.type(['2', '2', '', 'n', '', '0'], { FAKE_FAIL: 'pull ghcr.io' }), /nothing was changed/);
  assert.equal(host.file('acme/compose.yml'), compose);
});

const changes = (calls) => calls.filter((call) => !/version|info|inspect/.test(call));

test('adds a frontend to an installation, as a custom install would write it', (t) => {
  const host = server(t);
  host.type(install());
  const earlier = host.calls().length;
  const output = host.type(['9', 'ghcr.io/x/shop.site', '', '', '', '0'], { FAKE_PORT: '8080/tcp' });
  assert.match(output, /Added ghcr\.io\/x\/shop\.site:v1\.10\.0/);
  const calls = changes(host.calls().slice(earlier));
  assert.equal(calls[0], 'pull ghcr.io/x/shop.site:v1.10.0');
  assert.equal(calls[2], 'compose up -d --no-deps --wait --wait-timeout 120 frontend');
  assert.match(calls[3], /nc -z -w 2 frontend 8080/);
  assert.match(calls[4], /caddy validate/);
  assert.equal(calls[5], 'compose restart caddy');
  assert.match(
    host.file('acme/compose.yml'),
    /\nservices:\n  frontend:\n    image: ghcr\.io\/x\/shop\.site:v1\.10\.0\n    <<: \*defaults\n    restart: unless-stopped\n[^]*?      - api\n\n  caddy:\n/,
  );
  assert.ok(host.file('acme/Caddyfile').endsWith(
    '}\n\nexample.com, www.example.com {\n\theader Strict-Transport-Security "max-age=31536000"\n\treverse_proxy frontend:8080\n}\n',
  ));
  assert.match(host.type(['3', '', '0']), /Frontend: ghcr\.io\/x\/shop\.site:v1\.10\.0\n[^]*  www\.example\.com\n/);
  assert.match(host.type(['9', '', '0']), /already has a frontend/);
  assert.match(host.type(['2', '2', '1.9.0', '', '0']), /Frontend was v1\.10\.0, now v1\.9\.0/);
});

test('a frontend that cannot be added leaves no trace', (t) => {
  const host = server(t);
  host.type(install());
  const before = [host.file('acme/compose.yml'), host.file('acme/Caddyfile')];
  for (const fail of ['config -q', '--wait-timeout 120', 'nc -z', 'caddy validate']) {
    assert.match(host.type(['9', 'nginx:1', '', '', '0'], { FAKE_FAIL: fail }), /Undoing/, fail);
    assert.deepEqual([host.file('acme/compose.yml'), host.file('acme/Caddyfile')], before, fail);
  }
  assert.match(host.type(['9', 'nginx:1', 'n', '', '0'], { FAKE_FAIL: 'pull nginx' }), /from docker\.io failed[^]*nothing was changed/);
  assert.ok(!host.calls().includes('compose restart caddy'));
});

test('adds a frontend to old and proxied installations', (t) => {
  const host = server(t);
  host.type(install());
  host.write('acme/compose.yml', host.file('acme/compose.yml').replace('x-defaults: &defaults', 'x-defaults:').replaceAll('    <<: *defaults\n', ''));
  host.write('acme/Caddyfile', host.file('acme/Caddyfile').replaceAll(/^(?=[a-z])/gm, 'http://'));
  assert.match(host.type(['9', 'nginx:1', '', '', '0']), /Another web server/);
  assert.ok(!host.file('acme/compose.yml').includes('*defaults'));
  assert.match(host.file('acme/Caddyfile'), /\nhttp:\/\/example\.com, http:\/\/www\.example\.com \{\n[^}]*frontend:3000\n\}\n$/);
});

test('keeps a site the owner already put on the domain', (t) => {
  for (const site of ['example.com {', 'http://example.com {', 'www.example.com, example.com {']) {
    const host = server(t);
    host.type(install());
    host.write('acme/Caddyfile', `${host.file('acme/Caddyfile')}\n${site}\n}\n`);
    assert.match(host.type(['9', '', '0']), /already has a site for example\.com/, site);
  }
});

test('still upgrades a frontend installed under its old name', (t) => {
  const host = server(t);
  host.type(install(shop));
  host.write('acme/compose.yml', host.file('acme/compose.yml').replace('  frontend:', '  storefront:'));
  assert.match(host.type(['2', '2', '', '', '0']), /Frontend was v1\.0\.0, now v1\.10\.0/);
  assert.ok(host.calls().includes('compose up -d --no-deps --wait --wait-timeout 120 storefront'));
  assert.match(host.file('acme/compose.yml'), /  storefront:\n    image: \S+:v1\.10\.0\n/);
});

test('a failed backup stops the upgrade and returns to the menu', (t) => {
  const host = server(t);
  host.type(install());
  const output = host.type(['2', '0.2.0', '', '', '0'], { FAKE_FAIL: 'backup now' });
  assert.match(output, /the version was not changed/);
  assert.equal(output.match(/what do you want to do/g).length, 2);
  assert.equal(parseEnv(host.file('acme/.env')).RAYNO_VERSION, '0.1.0');
});

test('a failed download offers a login with a token and changes nothing', (t) => {
  const host = server(t);
  host.type(install());
  const earlier = host.calls().length;
  const output = host.type(['2', '0.2.0', '', '', '0'], { FAKE_FAIL: 'compose pull' });
  assert.match(output, /could not download 0\.2\.0; nothing was changed/);
  assert.deepEqual(host.calls().slice(earlier).filter((call) => /pull|login|backup|up -d/.test(call)), [
    'compose pull', 'login ghcr.io', 'compose pull',
  ]);
  assert.equal(parseEnv(host.file('acme/.env')).RAYNO_VERSION, '0.1.0');
});

test('asks which installation only when there are several', (t) => {
  const host = server(t);
  assert.match(host.type(['3', '', '0']), /no installation found/);
  host.type(install());
  assert.doesNotMatch(host.type(['3', '', '0']), /Which installation/);
  host.type(install({ brand: 'other' }));
  const output = host.type(['3', '2', '', '0']);
  assert.match(output, /Which installation/);
  assert.match(output, /Installation: \S+\/other\n/);
  assert.match(output, /Version: 0\.1\.0 \(shop\)/);
});

test('stop needs an explicit yes', (t) => {
  const host = server(t);
  host.type(install());
  host.type(['7', '', '', '0']);
  assert.ok(!host.calls().includes('compose stop'));
  host.type(['7', 'y', '', '0']);
  assert.ok(host.calls().includes('compose stop'));
});

/** A backup as the nightly job leaves it: the database dump, the keys, and the version that made them. */
function backupOf(host, stamp = '20260101T000000Z', version = '0.1.0') {
  host.write(`acme/backups/database/rayno-${stamp}.dump`, 'dump');
  host.write(`acme/backups/database/rayno-${stamp}.version`, `${version}\n`);
  host.write(`acme/backups/installation/rayno-${stamp}.tar.gz`, 'keys');
}

test('restore puts back the database and keys of a backup, after a backup of the current state', (t) => {
  const host = server(t);
  host.type(install());
  backupOf(host);
  const earlier = host.calls().length;
  const output = host.type(['10', '', 'y', '', '0']);
  assert.match(output, /Restored 20260101T000000Z \(Rayno 0\.1\.0\)/);
  const calls = host.calls().slice(earlier);
  const safety = calls.indexOf('compose run --rm backup now');
  assert.ok(safety >= 0);
  assert.ok(calls.indexOf('compose stop api media-worker admin') > safety);
  assert.ok(calls.some((call) => /DROP DATABASE IF EXISTS rayno.*pg_restore --no-owner --exit-on-error/.test(call)));
  assert.ok(calls.some((call) => /find \/data -mindepth 1 -delete/.test(call) && /rayno-20260101T000000Z\.tar\.gz/.test(call)));
  assert.ok(calls.includes('compose up -d'));
  assert.ok(calls.at(-1).startsWith('compose ps -a'));
});

test('restore brings back the version of the backup', (t) => {
  const host = server(t);
  host.type(install());
  backupOf(host, '20260101T000000Z', '0.0.9');
  host.type(['10', '', 'y', '', '0']);
  assert.equal(parseEnv(host.file('acme/.env')).RAYNO_VERSION, '0.0.9');
});

test('a failed restore names the backup taken before it', (t) => {
  const host = server(t);
  host.type(install());
  backupOf(host);
  const earlier = host.calls().length;
  const output = host.type(['10', '', 'y', '', '0'], { FAKE_FAIL: 'pg_restore' });
  assert.match(output, /the database was not restored[\s\S]*the state before is in rayno-\S+\.dump/);
  assert.ok(!host.calls().slice(earlier).includes('compose up -d'));
});

test('restore says so when there is no backup, and changes nothing', (t) => {
  const host = server(t);
  host.type(install());
  assert.match(host.type(['10', '', '0']), /there is no backup yet/);
  assert.ok(!host.calls().some((call) => /stop|DROP/.test(call)));
});

test('the offsite copy is set up from the menu, encrypted, and can be turned off', (t) => {
  const host = server(t);
  host.type(install());
  host.type(['11', '1', 'https://s3.example.com', 'rayno-backups', '', 'AKIA1234', 'sec/ret+key=1', '00:30', '', 'n', '', '0']);
  const env = parseEnv(host.file('acme/.env'));
  assert.equal(env.COMPOSE_FILE, 'compose.yml:offsite.yml');
  assert.equal(env.OFFSITE_ENDPOINT, 'https://s3.example.com');
  assert.equal(env.OFFSITE_REGION, 'auto');
  assert.equal(env.OFFSITE_PATH, 'rayno-backups/rayno-acme');
  assert.equal(env.OFFSITE_PASSWORD, 'OBSCURED');
  assert.equal(env.OFFSITE_SECRET_KEY, 'sec/ret+key=1');
  assert.equal(env.OFFSITE_MEDIA_BUCKET, 'acme');
  assert.match(env.OFFSITE_HOUR_UTC, /^\d+$/);
  assert.match(host.file('acme/offsite.yml'), /image: \$\{RCLONE_IMAGE\}/);
  assert.ok(!host.file('acme/offsite.yml').includes('sec/ret'));
  assert.match(host.file('acme/offsite.sh'), /rclone copy \/backups vault:backups/);
  assert.equal(parseEnv(host.file('acme/.env')).RAYNO_VERSION, '0.1.0');

  host.type(['11', '3', 'y', '', '0']);
  assert.ok(!host.file('acme/.env').includes('COMPOSE_FILE='));
  assert.ok(host.calls().includes('compose rm -sf offsite'));
});

test('refuses an old Docker Compose', (t) => {
  assert.match(server(t).type(['1', '', '0'], { FAKE_COMPOSE: 'v2.9.0' }), /2\.9\.0 is too old/);
});
