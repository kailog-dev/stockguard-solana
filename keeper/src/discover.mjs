// Build symbols.json: Solana tokenized stocks (Coingecko), checked against the real stock price
// (Finnhub, or Pyth with a key), keeping the ones with real DEX liquidity and sane prices.
//   npm run discover            -> writes symbols.json
//   npm run discover -- --dry   -> prints only
import fs from "node:fs";
import path from "node:path";
import { env, need } from "./env.mjs";
import { discoverTokenizedStocks, dexPrice } from "./coingecko.mjs";
import { findFeed, underlyingTicker } from "./pyth.mjs";
import { referencePrices, requireProvider } from "./reference.mjs";

need("COINGECKO_API_KEY", env.cgKey);
const dry = process.argv.includes("--dry");
const source = requireProvider();

const stocks = await discoverTokenizedStocks();
// xStocks only (the deepest Solana liquidity, one consistent issuer); one token per ticker.
const seen = new Set();
const candidates = stocks.filter((s) => /xstock/i.test(s.name) && !seen.has(underlyingTicker(s.symbol)) && seen.add(underlyingTicker(s.symbol)));
console.log(`Coingecko: ${stocks.length} tokenized stocks on Solana, ${candidates.length} xStocks to price`);

const rows = [];
for (const s of candidates) {
  const ticker = underlyingTicker(s.symbol);
  let feed = null, dex = null;
  // Pyth feed id is only needed when Pyth is the reference provider (feed search needs no key).
  if (source === "pyth") {
    try { feed = await findFeed(ticker); } catch (e) { console.warn(`  pyth ${ticker}: ${e.message}`); }
    if (!feed) continue;
  }
  try { dex = await dexPrice(s.mint); } catch (e) { console.warn(`  pools ${s.symbol}: ${e.message}`); }
  if (!dex?.price) continue;
  rows.push({ symbol: s.symbol, ticker, name: s.name, mint: s.mint, coingeckoId: s.coingeckoId, pythFeedId: feed, liquidityUsd: Math.round(dex.liquidityUsd), dexUsd: dex.price });
  console.log(`  ✓ ${s.symbol.padEnd(8)} ${ticker.padEnd(6)} liq $${Math.round(dex.liquidityUsd).toLocaleString()}  dex $${dex.price.toFixed(2)}${dex.dropped.length ? `  (ignored ${dex.dropped.length} mispriced pool)` : ""}`);
}

// Sanity check against the real stock. A gap above SANITY_PCT on a discovery scan is almost always
// a data problem (share multiplier, wrong feed, broken pool), not a live depeg: report it, skip it.
const SANITY_PCT = 0.5;
console.log(`\nChecking ${rows.length} against the real stock (${source})…`);
const refs = await referencePrices(rows, { paceMs: source === "finnhub" ? 1100 : 0 });
for (const r of rows) {
  const ref = refs.get(r.ticker);
  r.refUsd = ref?.price ?? null;
  r.gap = r.refUsd ? r.dexUsd / r.refUsd - 1 : null;
}
const bad = rows.filter((r) => r.gap === null || Math.abs(r.gap) > SANITY_PCT);
if (bad.length) {
  console.log(`\nSkipped ${bad.length} (no reference price, or gap > ${SANITY_PCT * 100}% = data problem):`);
  for (const r of bad) console.log(`  - ${r.symbol.padEnd(8)} dex $${r.dexUsd.toFixed(2)} ref ${r.refUsd ? "$" + r.refUsd.toFixed(2) : "n/a"}`);
}
const good = rows.filter((r) => !bad.includes(r));
console.log(`\nUsable (${good.length}):`);
for (const r of good) console.log(`  ${r.symbol.padEnd(8)} dex $${r.dexUsd.toFixed(2)}  ref $${r.refUsd.toFixed(2)}  gap ${(r.gap * 100).toFixed(2)}%  liq $${r.liquidityUsd.toLocaleString()}`);
// The headline number for the README / demo: how much of the long tail is off its real stock right now.
const off = good.filter((r) => Math.abs(r.gap) * 10000 > env.tripBps);
console.log(`\n⚑ ${off.length} of ${good.length} xStocks are more than ${env.tripBps / 100}% away from the real stock right now:`);
for (const r of off.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))) console.log(`    ${r.symbol.padEnd(8)} ${(r.gap * 100).toFixed(1).padStart(6)}%  liq $${r.liquidityUsd.toLocaleString()}`);

// Cache every usable candidate so `npm run pick -- mux uberx` can add breakers without a full rescan.
const cacheFile = path.join(path.dirname(env.symbolsFile), "data", "candidates.json");
fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
fs.writeFileSync(cacheFile, JSON.stringify({ at: new Date().toISOString(), source, candidates: good }, null, 2));

rows.length = 0; rows.push(...good);
rows.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
const keep = rows.slice(0, env.maxSymbols);
console.log(`\nKeeping top ${keep.length} by DEX liquidity (MAX_SYMBOLS=${env.maxSymbols}).`);
if (!dry) {
  fs.writeFileSync(env.symbolsFile, JSON.stringify(keep, null, 2));
  console.log(`Wrote ${env.symbolsFile}`);
}
