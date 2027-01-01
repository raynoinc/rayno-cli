import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const launcher = fileURLToPath(new URL('../launcher', import.meta.url)).replaceAll('\\', '/');
const menu = (text) => `#!/usr/bin/env bash\n# rayno: menu\necho "${text} $*"\n`;

function server(t) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'rayno-launcher-')).replaceAll('\\', '/');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(`${root}/bin`);
  // Answers with the file named after the host, or fails as a blocked address does.
  writeFileSync(
    `${root}/bin/curl`,
    `#!/bin/sh
for a; do case "$a" in https://*) host=\${a#https://}; host=\${host%%/*} ;; esac; out=$a; done
[ -f "$FAKE_ROOT/$host" ] && cp "$FAKE_ROOT/$host" "$out"
`,
  );
  chmodSync(`${root}/bin/curl`, 0o755);
  return {
    root,
    serve: (host, text) => (text === null ? rmSync(`${root}/${host}`) : writeFileSync(`${root}/${host}`, text)),
    run: () =>
      spawnSync('bash', ['-c', 'PATH="$(cd "$FAKE_ROOT/bin" && pwd):$PATH" bash "$0" arg', launcher], {
        encoding: 'utf8',
        env: { ...process.env, FAKE_ROOT: root, RAYNO_STATE: `${root}/state` },
      }),
  };
}

test('every run opens the newest menu', (t) => {
  const host = server(t);
  host.serve('raw.githubusercontent.com', menu('one'));
  assert.equal(host.run().stdout, 'one arg\n');
  host.serve('raw.githubusercontent.com', menu('two'));
  assert.equal(host.run().stdout, 'two arg\n');
  assert.deepEqual(readdirSync(`${host.root}/state`), ['menu']);
});

test('falls back to the second address, then to the last menu', (t) => {
  const host = server(t);
  host.serve('api.github.com', menu('api'));
  assert.equal(host.run().stdout, 'api arg\n');
  host.serve('api.github.com', null);
  const offline = host.run();
  assert.equal(offline.stdout, 'api arg\n');
  assert.match(offline.stderr, /GitHub did not answer; using the menu of \d{4}-/);
});

test('never runs or keeps something that is not a complete menu', (t) => {
  const host = server(t);
  for (const bad of ['<html>blocked</html>', `${menu('x')}if true; then\n`]) {
    host.serve('raw.githubusercontent.com', bad);
    const result = host.run();
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.ok(!existsSync(`${host.root}/state/menu`));
  }
  host.serve('raw.githubusercontent.com', menu('good'));
  host.run();
  host.serve('raw.githubusercontent.com', '<html>blocked</html>');
  assert.equal(host.run().stdout, 'good arg\n');
  assert.equal(readFileSync(`${host.root}/state/menu`, 'utf8'), menu('good'));
});
