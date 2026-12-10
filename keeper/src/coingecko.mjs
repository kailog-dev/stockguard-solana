// Coingecko API: discover Solana tokenized stocks and price them from real DEX pools.
// Data attributed in the UI: "Price data by Coingecko".
import { env } from "./env.mjs";

let fetchImpl = globalThis.fetch;
export const _setFetch = (f) => { fetchImpl = f; };

async function cg(path, params = {}) {
  const url = new URL(env.cgBase + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  const headers = { accept: "application/json" };
  // Pro/Analyst keys use the pro header; demo keys use the demo header.
  if (env.cgKey) headers[env.cgBase.includes("pro-api") ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = env.cgKey;
  for (let attempt = 1; attempt <= 4; attempt++) {
    const r = await fetchImpl(url, { headers });
    if (r.ok) return r.json();
    if (r.status === 429 || r.status >= 500) {
      await new Promise((res) => setTimeout(res, 1000 * 2 ** attempt));
      continue;
    }
    const body = await r.text().catch(() => "");
    throw new Error(`Coingecko ${r.status} ${path}: ${body.slice(0, 200)}`);
  }
  throw new Error(`Coingecko retries exhausted: ${path}`);
}

/** Tokenized stocks with a Solana mint, from /coins/list?include_platform=true. */
export async function discoverTokenizedStocks() {
  const list = await cg("/coins/list", { include_platform: true });
  const out = [];
  for (const c of list) {
    const mint = c.platforms?.solana;
    if (!mint) continue;
    const name = `${c.name} ${c.symbol}`.toLowerCase();
    if (!/xstock|tokenized stock|ondo global|backed /.test(name)) continue;
    out.push({ coingeckoId: c.id, symbol: c.symbol, name: c.name, mint });
  }
  return out;
}

/**
 * Liquidity-weighted DEX price of `mint` across its Solana pools.
 * Pools under MIN_POOL_LIQUIDITY_USD are ignored so a dust pool can't move the number.
 */
export async function dexPrice(mint) {
  const res = await cg(`/onchain/networks/solana/tokens/${mint}/pools`, { page: 1 });
  return weightPools(mint, res?.data ?? [], env.minPoolLiquidityUsd);
}

export function weightPools(mint, pools, minLiquidity) {
  const self = `solana_${mint}`;
  const used = [];
  for (const p of pools) {
    const a = p.attributes ?? {};
    const liq = Number(a.reserve_in_usd);
    const isBase = p.relationships?.base_token?.data?.id === self;
    const price = Number(isBase ? a.base_token_price_usd : a.quote_token_price_usd);
    if (!(liq >= minLiquidity) || !(price > 0)) continue;
    used.push({ address: a.address, name: a.name, dex: p.relationships?.dex?.data?.id, liquidityUsd: liq, priceUsd: price });
  }
  if (!used.length) return { price: null, liquidityUsd: 0, pools: [], dropped: [] };
  // Robust step: one mispriced pool (bad decimals, stale quote) must not move the price.
  // Take the liquidity-weighted median, then drop pools more than OUTLIER_PCT away from it.
  const med = weightedMedian(used);
  const kept = used.filter((p) => Math.abs(p.priceUsd / med - 1) <= OUTLIER_PCT);
  const dropped = used.filter((p) => !kept.includes(p));
  const totalLiq = kept.reduce((s, p) => s + p.liquidityUsd, 0);
  const price = kept.reduce((s, p) => s + p.priceUsd * p.liquidityUsd, 0) / totalLiq;
  kept.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  return { price, liquidityUsd: totalLiq, pools: kept.slice(0, 5), dropped };
}

const OUTLIER_PCT = 0.25;

export function weightedMedian(items) {
  const xs = [...items].sort((a, b) => a.priceUsd - b.priceUsd);
  const half = xs.reduce((s, p) => s + p.liquidityUsd, 0) / 2;
  let acc = 0;
  for (const p of xs) { acc += p.liquidityUsd; if (acc >= half) return p.priceUsd; }
  return xs[xs.length - 1].priceUsd;
}
