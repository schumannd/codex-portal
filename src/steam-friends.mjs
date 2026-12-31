import {randomInt} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';

const steamId = /^\d{17}$/;
const summaryLimit = 100;
const readyMessage = 'Steam friend alerts are active for adam_der_profi.';
const callWindowMs = 120000;

export function openSteamMonitor({store, account, recipient, key, fetchSteam = fetch}) {
  const {db, get, run, all} = store;
  db.exec(`
    CREATE TABLE IF NOT EXISTS steam_friend_state (
      account TEXT NOT NULL, recipient INTEGER NOT NULL, statuses TEXT NOT NULL,
      PRIMARY KEY (account, recipient)
    );
    CREATE TABLE IF NOT EXISTS steam_friend_alerts (
      id INTEGER PRIMARY KEY, account TEXT NOT NULL, recipient INTEGER NOT NULL, text TEXT NOT NULL,
      call_until INTEGER
    );
  `);
  if (!all('PRAGMA table_info(steam_friend_alerts)').some(column => column.name === 'call_until')) {
    db.exec('ALTER TABLE steam_friend_alerts ADD COLUMN call_until INTEGER');
  }

  async function request(method, params, signal) {
    const url = new URL(`https://api.steampowered.com/ISteamUser/${method}/`);
    url.search = new URLSearchParams({key, ...params});
    let response;
    try {
      response = await fetchSteam(url, {signal, redirect: 'error'});
    } catch {
      throw Error('Steam Web API request failed');
    }
    if (!response.ok) throw Error(`Steam ${method} returned HTTP ${response.status}`);
    return response.json().catch(() => {
      throw Error('Steam Web API returned invalid JSON');
    });
  }

  async function scan(signal) {
    const result = await request('GetFriendList/v1', {steamid: account, relationship: 'friend'}, signal);
    const friends = result?.friendslist?.friends;
    if (!Array.isArray(friends) || friends.some(friend => typeof friend?.steamid !== 'string' || !steamId.test(friend.steamid))) {
      throw Error('Steam returned an invalid friends list');
    }

    const ids = [...new Set(friends.map(friend => friend.steamid))];
    const players = new Map();
    for (let offset = 0; offset < ids.length; offset += summaryLimit) {
      const batch = ids.slice(offset, offset + summaryLimit);
      const result = await request('GetPlayerSummaries/v2', {steamids: batch.join(',')}, signal);
      if (!Array.isArray(result?.response?.players)) throw Error('Steam returned invalid player summaries');
      const requested = new Set(batch);
      for (const player of result.response.players) {
        if (requested.has(player?.steamid)) players.set(player.steamid, player);
      }
    }

    db.exec('BEGIN IMMEDIATE');
    try {
      const row = get('SELECT statuses FROM steam_friend_state WHERE account=? AND recipient=?', account, recipient);
      const previous = JSON.parse(row?.statuses ?? '{}');
      const current = {};
      const alerts = row ? [] : [{text: readyMessage, callUntil: null}];
      for (const id of ids) {
        const player = players.get(id);
        const status = player?.personastate;
        if (Number.isInteger(status) && status >= 1 && status <= 6) current[id] = true;
        // Steam also reports state 0 when presence is hidden.
        else if (status === 0 && player.communityvisibilitystate === 3) current[id] = false;
        else if (previous[id] !== undefined) current[id] = previous[id];
        if (previous[id] !== undefined && current[id] !== undefined && previous[id] !== current[id]) {
          const name = (typeof player.personaname === 'string' ? player.personaname : '')
            .replace(/\s+/g, ' ').trim().slice(0, 120) || id;
          const change = current[id] ? 'came online' : 'went offline';
          alerts.push({
            text: `${name} ${change} on Steam.`,
            callUntil: current[id] ? Date.now() + callWindowMs : null
          });
        }
      }
      run(`INSERT INTO steam_friend_state VALUES(?,?,?)
        ON CONFLICT(account,recipient) DO UPDATE SET statuses=excluded.statuses`,
      account, recipient, JSON.stringify(current));
      for (const {text, callUntil} of alerts) {
        run('INSERT INTO steam_friend_alerts(account,recipient,text,call_until) VALUES(?,?,?,?)',
          account, recipient, text, callUntil);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  async function deliver(send) {
    const pending = all('SELECT id,text FROM steam_friend_alerts WHERE account=? AND recipient=? ORDER BY id LIMIT 20',
      account, recipient);
    if (!pending.length) return;
    await send(pending.map(alert => alert.text).join('\n'));
    run('DELETE FROM steam_friend_alerts WHERE account=? AND recipient=? AND id<=?',
      account, recipient, pending.at(-1).id);
  }

  async function ring(call, signal) {
    // Consume the batch before dialing. The provider may place the call even if the request times out.
    const {changes} = run('UPDATE steam_friend_alerts SET call_until=NULL WHERE account=? AND recipient=? AND call_until>?',
      account, recipient, Date.now());
    if (changes) await call('A Steam friend came online. Check Telegram for details.', signal);
  }

  return {scan, deliver, ring};
}

export async function watchSteamFriends({store, recipient, send, call, signal}) {
  const {TELEGRAM_STEAM_ID: account, TELEGRAM_STEAM_API_KEY: key} = process.env;
  if (!account && !key) return;
  if (!steamId.test(account) || !/^[a-f0-9]{32}$/i.test(key)) {
    console.error('Steam alerts require TELEGRAM_STEAM_ID and TELEGRAM_STEAM_API_KEY');
    return;
  }

  const monitor = openSteamMonitor({store, account, recipient, key});
  let deliveryRetryAt = 0;
  while (!signal.aborted) {
    const started = performance.now();
    try {
      await monitor.scan(AbortSignal.any([signal, AbortSignal.timeout(20000)]));
    } catch (error) {
      if (!signal.aborted) console.error(`Steam friend poll failed: ${error.message}`);
    }
    if (signal.aborted) break;
    const callTask = call && monitor.ring(call, signal).catch(error => {
      if (!signal.aborted) console.error(error.message);
    });
    if (Date.now() >= deliveryRetryAt) {
      try {
        await monitor.deliver(send);
      } catch (error) {
        deliveryRetryAt = Date.now() + (error.retryAfter || 0) * 1000;
        if (!signal.aborted) console.error('Steam alert delivery failed; will retry');
      }
    }
    await callTask;
    const delay = Math.max(0, randomInt(30000, 60001) - (performance.now() - started));
    await sleep(delay, undefined, {signal}).catch(() => {});
  }
}
