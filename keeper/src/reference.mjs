// Reference price of the real (underlying) US stock.
//
// Two providers, picked by which key is in .env:
//   FINNHUB_API_KEY  -> Finnhub /quote + /stock/market-status (free key, 60 calls/min)
//   PYTH_API_KEY     -> Pyth Hermes with a Bearer key (paid plan / trial since Aug 2026)
// Finnhub is preferred when both are set.
//
// Returns Map<ticker, { price, publishTime, marketOpen, source }>.
import { env } from "./env.mjs";
import * as pyth from "./pyth.mjs";

let fetchImpl = globalThis.fetch;
export const _setFetch = (f) => { fetchImpl = f; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const provider = () => (env.finnhubKey ? "finnhub" : env.pythKey ? "pyth" : null);

export function requireProvider() {
  if (provider()) return provider();
  console.error("\n✗ No reference price provider. Add FINNHUB_API_KEY (free at finnhub.io) to keeper/.env.\n");
  process.exit(1);
}

async function finnhub(path) {
  const sep = path.includes("?") ? "&" : "?";
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetchImpl(`https://finnhub.io/api/v1${path}${sep}token=${encodeURIComponent(env.finnhubKey)}`);
    if (r.status === 429) { await sleep(2000 * (attempt + 1)); continue; }
    if (!r.ok) throw new Error(`Finnhub ${r.status}`);
    return r.json();
  }
  throw new Error("Finnhub 429 (rate limit)");
}

/** Pure: turn a Finnhub /quote body into a reference row (or null when Finnhub has no data). */
export function parseFinnhubQuote(q, marketOpen) {
  const price = Number(q?.c);
  if (!(price > 0)) return null;
  return { price, publishTime: Number(q.t) || 0, marketOpen: Boolean(marketOpen), source: "finnhub" };
}

/**
 * @param rows [{ ticker, pythFeedId? }]
 * @param opts { paceMs } spacing between Finnhub calls (keep under 60/min on big scans)
 */
export async function referencePrices(rows, { paceMs = 0 } = {}) {
  const out = new Map();
  if (provider() === "finnhub") {
    let open = false;
    try { open = Boolean((await finnhub("/stock/market-status?exchange=US"))?.isOpen); }
    catch (e) { console.warn(`  finnhub market-status: ${e.message} (assuming closed)`); }
    for (const r of rows) {
      try {
        const row = parseFinnhubQuote(await finnhub(`/quote?symbol=${encodeURIComponent(r.ticker)}`), open);
        if (row) out.set(r.ticker, row);
        else console.warn(`  finnhub: no quote for ${r.ticker}`);
      } catch (e) { console.warn(`  finnhub ${r.ticker}: ${e.message}`); }
      if (paceMs) await sleep(paceMs);
    }
    return out;
  }
  if (provider() === "pyth") {
    const withFeed = rows.filter((r) => r.pythFeedId);
    const byFeed = await pyth.latest(withFeed.map((r) => r.pythFeedId));
    for (const r of withFeed) {
      const v = byFeed.get(r.pythFeedId);
      if (v) out.set(r.ticker, { ...v, source: "pyth" });
    }
    return out;
  }
  throw new Error("no reference provider configured");
}
