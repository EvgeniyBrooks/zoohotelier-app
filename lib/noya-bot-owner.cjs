'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {setTimeout: sleep} = require('node:timers/promises');

// The rolling web replicas share Amvera's persistent volume. Only the owner
// runs getUpdates and the background membership sweep. A crashed owner leaves
// a unique marker, so an old replica can never unlink its successor's marker.
const STALE_MS = 60_000;
const HEARTBEAT_MS = 5_000;
const MARKER = /^[a-f0-9-]{36}$/;

async function claim(root, now = Date.now()) {
  const dir = path.join(root, 'polling');
  try {
    await fs.mkdir(dir, {mode:0o700});
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    try {
      const entries = await fs.readdir(dir);
      if (entries.length > 1 || (entries.length && !MARKER.test(entries[0]))) {
        throw new Error('Unexpected polling marker');
      }
      const old = entries.length ? path.join(dir, entries[0]) : null;
      if (now - (await fs.stat(old || dir)).mtimeMs < STALE_MS) return null;
      if (old) await fs.unlink(old);
      await fs.rmdir(dir); // Only succeeds if still empty.
    } catch (e) {
      if (!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code)) throw e;
    }
    return null;
  }

  const file = path.join(dir, randomUUID());
  await fs.writeFile(file, '', {flag:'wx', mode:0o600});
  return {
    async renew() {
      const at = new Date();
      await fs.utimes(file, at, at);
    },
    async release() {
      try {
        await fs.unlink(file);
        await fs.rmdir(dir);
      } catch (e) {
        if (!['ENOENT','ENOTEMPTY','EEXIST'].includes(e.code)) throw e;
      }
    }
  };
}

async function runOwner(lease, signal, createBot, fetcher) {
  const worker = new AbortController();
  const stop = AbortSignal.any([signal, worker.signal]);
  let validUntil = Date.now() + STALE_MS / 2;
  const guardedFetch = (url, options = {}) => {
    if (Date.now() >= validUntil) worker.abort();
    stop.throwIfAborted();
    const combined = options.signal ? AbortSignal.any([stop, options.signal]) : stop;
    return fetcher(url, {...options, signal:combined});
  };
  try {
    stop.throwIfAborted();
    const bot = createBot({fetcher:guardedFetch, signal:stop});
    // Keep refreshing the lease even if the Telegram API takes time to reply.
    bot.bootstrap().catch(() => worker.abort());
    while (!stop.aborted) {
      await sleep(HEARTBEAT_MS, undefined, {signal:stop});
      const now = Date.now();
      if (now >= validUntil) break;
      await lease.renew();
      validUntil = now + STALE_MS / 2;
    }
  } finally {
    worker.abort();
    await lease.release();
  }
}

async function supervise({signal, root='/data/.noya-bot', createBot, fetcher=fetch}) {
  while (!signal.aborted) {
    try {
      const created = await fs.mkdir(root, {recursive:true, mode:0o700});
      // One-time handover from the previous release, which had no lease.
      if (created) await sleep(30_000, undefined, {signal});
      const lease = await claim(root);
      if (lease) await runOwner(lease, signal, createBot, fetcher);
    } catch (error) {
      if (!signal.aborted) console.warn('NOYA bot owner retry', error.code || error.name);
    }
    if (!signal.aborted) await sleep(1500, undefined, {signal}).catch(()=>{});
  }
}
module.exports = {claim, supervise, STALE_MS};
