import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {regularChatOptions, regularWorkspace} from '../src/regular-chat.mjs';

test('regular Codex runs only through the isolated launcher with no repository tools', t => {
  const data = mkdtempSync(join(tmpdir(), 'regular-chat-'));
  t.after(() => rmSync(data, {recursive: true, force: true}));
  const cwd = regularWorkspace(data, 'session');
  const options = regularChatOptions(data, 'session');
  const launch = options.launch('codex', cwd);
  assert.equal(launch.command, '/usr/bin/bwrap');
  assert.ok(launch.args.includes('--clearenv'));
  assert.ok(launch.args.includes('--unshare-pid'));
  assert.deepEqual(launch.args.slice(-3), ['--', 'codex', 'app-server']);
  assert.equal(options.dynamicTools, undefined);
  assert.equal(options.onToolCall, undefined);
  assert.equal(options.config['features.shell_tool'], false);
  assert.equal(options.config.web_search, 'disabled');

  const mounts = launch.args.flatMap((arg, index) =>
    ['--bind', '--ro-bind'].includes(arg) ? [launch.args.slice(index + 1, index + 3)] : []);
  assert.deepEqual(mounts.filter(([source]) => source.startsWith(data)), [
    [join(data, 'regular-codex', 'session'), '/chat-home'], [cwd, '/workspace']
  ]);
});

test('Linux launcher masks host files and permits reading the isolated workspace', {
  skip: process.env.TEST_REGULAR_BWRAP !== '1'
}, t => {
  const data = mkdtempSync(join(tmpdir(), 'regular-chat-'));
  t.after(() => rmSync(data, {recursive: true, force: true}));
  const cwd = regularWorkspace(data, 'session');
  const hostAuth = join(data, 'host-codex');
  mkdirSync(hostAuth);
  mkdirSync(cwd, {recursive: true});
  writeFileSync(join(cwd, 'attachment'), 'visible');
  writeFileSync(join(hostAuth, 'auth.json'), '{}');
  writeFileSync(join(hostAuth, 'AGENTS.md'), 'private');
  writeFileSync(join(data, 'davids-brain'), 'private');
  const launch = regularChatOptions(data, 'session').launch('/bin/sh', cwd);
  launch.args[launch.args.indexOf('/chat-home/auth.json') - 1] = join(hostAuth, 'auth.json');
  const result = spawnSync(launch.command, [
    ...launch.args.slice(0, -1), '-ec',
    'test "$(cat attachment)" = visible; test -r "$CODEX_HOME/auth.json"; test ! -e "$CODEX_HOME/AGENTS.md"; test ! -e "$1"; test ! -e "$2"',
    'sh', join(data, 'davids-brain'), join(hostAuth, 'AGENTS.md')
  ], {cwd, encoding: 'utf8', timeout: 10000});
  assert.equal(result.status, 0, result.error?.message || result.stderr);
});
