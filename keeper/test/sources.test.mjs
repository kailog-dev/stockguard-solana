import test from "node:test";
import assert from "node:assert/strict";
import { weightPools } from "../src/coingecko.mjs";
import { parseLatest, underlyingTicker } from "../src/pyth.mjs";
import { parseFinnhubQuote } from "../src/reference.mjs";

const MINT = "XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB";
const pool = (base, liq, basePx, quotePx, addr) => ({
  attributes: { address: addr, name: addr, reserve_in_usd: String(liq), base_token_price_usd: String(basePx), quote_token_price_usd: String(quotePx) },
  relationships: { base_token: { data: { id: base } }, dex: { data: { id: "raydium" } } },
});

test("weightPools: liquidity-weighted, picks the right side, drops thin pools", () => {
  const pools = [
    pool(`solana_${MINT}`, 300000, 400, 1, "A"),          // our token is base -> 400
    pool("solana_USDC", 100000, 1, 404, "B"),              // our token is quote -> 404
    pool(`solana_${MINT}`, 1000, 999, 1, "THIN"),         // under min liquidity -> ignored
  ];
  const r = weightPools(MINT, pools, 5000);
  assert.equal(r.liquidityUsd, 400000);
  assert.equal(r.price, (400 * 300000 + 404 * 100000) / 400000);
  assert.equal(r.pools.length, 2);
  assert.equal(r.pools[0].address, "A");
});

test("weightPools: a mispriced pool is dropped, not averaged in", () => {
  const pools = [
    pool(`solana_${MINT}`, 300000, 45, 1, "GOOD1"),
    pool(`solana_${MINT}`, 200000, 45.2, 1, "GOOD2"),
    pool(`solana_${MINT}`, 150000, 45000, 1, "BROKEN"), // e.g. wrong decimals
  ];
  const r = weightPools(MINT, pools, 5000);
  assert.ok(Math.abs(r.price - 45.08) < 0.01, `price ${r.price}`);
  assert.equal(r.dropped.length, 1);
  assert.equal(r.dropped[0].address, "BROKEN");
});

test("weightPools: no usable pool -> null price", () => {
  assert.equal(weightPools(MINT, [pool(`solana_${MINT}`, 10, 1, 1, "X")], 5000).price, null);
});

test("parseLatest: price * 10^expo and market-open from publish age", () => {
  const now = 1_765_000_000;
  const res = { parsed: [
    { id: "aa", price: { price: "41234000", expo: -5, publish_time: now - 10 } },
    { id: "0xbb", price: { price: "25000", expo: -2, publish_time: now - 4000 } },
  ] };
  const m = parseLatest(res, now, 180);
  assert.equal(m.get("0xaa").price, 412.34);
  assert.equal(m.get("0xaa").marketOpen, true);
  assert.equal(m.get("0xbb").price, 250);
  assert.equal(m.get("0xbb").marketOpen, false);
});

test("underlyingTicker", () => {
  assert.equal(underlyingTicker("TSLAx"), "TSLA");
  assert.equal(underlyingTicker("SPYx"), "SPY");
});

test("parseFinnhubQuote: price, timestamp, market flag; zero means no data", () => {
  assert.deepEqual(parseFinnhubQuote({ c: 351.22, t: 1765000000 }, true), { price: 351.22, publishTime: 1765000000, marketOpen: true, source: "finnhub" });
  assert.equal(parseFinnhubQuote({ c: 0, t: 0 }, false), null);
  assert.equal(parseFinnhubQuote(null, false), null);
});
