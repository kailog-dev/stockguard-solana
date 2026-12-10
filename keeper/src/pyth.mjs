// Reference price of the real stock from Pyth Hermes (US equity feeds).
// Pyth regular-hours equity feeds stop publishing when the US market is closed; we use the
// age of the last publish to know whether the market is open, and the program applies a
// wider threshold while it is closed.
import { env } from "./env.mjs";

let fetchImpl = globalThis.fetch;
export const _setFetch = (f) => { fetchImpl = f; };

async function hermes(path) {
  const headers = { accept: "application/json" };
  if (env.pythKey) headers.authorization = `Bearer ${env.pythKey}`; // required since the Aug 2026 Pyth Core upgrade
  const r = await fetchImpl(env.pythBase + path, { headers });
  if (!r.ok) throw new Error(`Pyth ${r.status} ${path}`);
  return r.json();
}

/** "TSLAx" -> "TSLA", "SPYx" -> "SPY". */
export const underlyingTicker = (symbol) => String(symbol).replace(/x$/i, "").toUpperCase();

/** Find the Pyth feed id for a US ticker (exact match on Equity.US.<T>/USD). */
export async function findFeed(ticker) {
  const list = await hermes(`/v2/price_feeds?query=${encodeURIComponent(ticker)}&asset_type=equity`);
  const want = `Equity.US.${ticker}/USD`.toUpperCase();
  const hit = list.find((f) => String(f.attributes?.symbol || "").toUpperCase() === want);
  return hit ? (hit.id.startsWith("0x") ? hit.id : `0x${hit.id}`) : null;
}

/** Latest prices for many feed ids. Returns Map<feedId, {price, publishTime, marketOpen}>.
 *  Hermes rejects very long id lists (we saw 401 with 41 ids), so ask in small chunks; if a chunk
 *  still fails, retry its ids one by one and skip only the ones that fail. */
const CHUNK = 8;
export async function latest(feedIds, nowSec = Math.floor(Date.now() / 1000)) {
  const out = new Map();
  const ask = async (ids) => {
    const qs = ids.map((id) => `ids[]=${encodeURIComponent(id)}`).join("&");
    const res = await hermes(`/v2/updates/price/latest?${qs}&parsed=true`);
    for (const [k, v] of parseLatest(res, nowSec, env.marketOpenMaxAgeSec)) out.set(k, v);
  };
  for (let i = 0; i < feedIds.length; i += CHUNK) {
    const ids = feedIds.slice(i, i + CHUNK);
    try { await ask(ids); }
    catch (e) {
      for (const id of ids) {
        try { await ask([id]); } catch (e2) { console.warn(`  pyth: no price for ${id.slice(0, 10)}… (${e2.message.split(" /")[0]})`); }
      }
    }
  }
  if (!out.size && feedIds.length) throw new Error("Pyth returned no prices (all requests failed)");
  return out;
}

export function parseLatest(res, nowSec, maxAge) {
  const out = new Map();
  for (const p of res?.parsed ?? []) {
    const id = p.id.startsWith("0x") ? p.id : `0x${p.id}`;
    const expo = Number(p.price.expo);
    const price = expo < 0 ? Number(p.price.price) / 10 ** -expo : Number(p.price.price) * 10 ** expo; // divide: avoids 412.34000000000003
    const publishTime = Number(p.price.publish_time);
    out.set(id, { price, publishTime, marketOpen: nowSec - publishTime <= maxAge });
  }
  return out;
}
