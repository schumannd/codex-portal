import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {openSteamMonitor} from '../src/steam-friends.mjs';

test('Steam monitor scopes alerts, batches summaries, and only reports observed transitions', async t => {
  const account = '76561198000000000';
  const friends = Array.from({length: 101}, (_, i) => String(76561198000000001n + BigInt(i)));
  const key = 'a'.repeat(32);
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  const store = {
    db,
    run: (sql, ...args) => db.prepare(sql).run(...args),
    get: (sql, ...args) => db.prepare(sql).get(...args),
    all: (sql, ...args) => db.prepare(sql).all(...args)
  };
  db.exec(`CREATE TABLE steam_friend_alerts (
    id INTEGER PRIMARY KEY, account TEXT NOT NULL, recipient INTEGER NOT NULL, text TEXT NOT NULL
  )`);
  const statuses = new Map([[friends[0], 1], [friends[1], 0], [friends[2], 2]]);
  const batches = [];
  let failLastBatch = false;
  async function fetchSteam(url) {
    assert.equal(url.origin, 'https://api.steampowered.com');
    assert.equal(url.searchParams.get('key'), key);
    if (url.pathname.endsWith('GetFriendList/v1/')) {
      assert.equal(url.searchParams.get('steamid'), account);
      return Response.json({friendslist: {friends: friends.map(steamid => ({steamid}))}});
    }
    assert.equal(url.pathname, '/ISteamUser/GetPlayerSummaries/v2/');
    const ids = url.searchParams.get('steamids').split(',');
    batches.push(ids.length);
    if (ids.length === 1 && failLastBatch) return new Response(null, {status: 503});
    const players = ids.filter(id => statuses.has(id)).map(steamid => ({
      steamid, personaname: steamid, personastate: statuses.get(steamid),
      communityvisibilitystate: steamid === friends[2] && statuses.get(steamid) === 0 ? 1 : 3
    }));
    return Response.json({response: {players}});
  }

  const open = recipient => openSteamMonitor({store, account, recipient, key, fetchSteam});
  const monitor = open(101);
  const messages = [];
  const send = async text => messages.push(text);
  const calls = [];
  const call = async text => calls.push(text);
  await monitor.scan();
  await monitor.ring(call);
  assert.deepEqual(batches, [100, 1]);
  await monitor.deliver(send);
  assert.deepEqual(messages, ['Steam friend alerts are active for adam_der_profi.']);
  assert.equal(calls.length, 0);

  statuses.set(friends[1], 1);
  statuses.set(friends[2], 0);
  failLastBatch = true;
  await assert.rejects(monitor.scan(), /HTTP 503/);
  await monitor.deliver(send);
  assert.equal(messages.length, 1);

  failLastBatch = false;
  await monitor.scan();
  await open(202).ring(call);
  assert.equal(calls.length, 0);
  await monitor.ring(call);
  assert.deepEqual(calls, ['A Steam friend came online. Check Telegram for details.']);
  await assert.rejects(monitor.deliver(async () => {throw Error('delivery failed');}), /delivery failed/);
  await open(202).deliver(send);
  assert.equal(messages.length, 1);

  const reopened = open(101);
  await reopened.ring(call);
  assert.equal(calls.length, 1);
  await reopened.deliver(send);
  assert.equal(messages[1], `${friends[1]} came online on Steam.`);
  statuses.set(friends[2], 1);
  statuses.set(friends[3], 1);
  await reopened.scan();
  await reopened.ring(call);
  await reopened.deliver(send);
  assert.equal(messages.length, 2);

  statuses.set(friends[1], 0);
  await reopened.scan();
  await reopened.deliver(send);
  assert.equal(messages[2], `${friends[1]} went offline on Steam.`);
  await reopened.scan();
  await reopened.deliver(send);
  assert.equal(messages.length, 3);
  assert.equal(calls.length, 1);

  statuses.set(friends[0], 0);
  await reopened.scan();
  statuses.set(friends[0], 1);
  await reopened.scan();
  await assert.rejects(reopened.ring(async () => {throw Error('call failed');}), /call failed/);
  await reopened.ring(call);
  assert.equal(calls.length, 1);
  await reopened.deliver(send);
  assert.match(messages.at(-1), /came online on Steam/);
});
