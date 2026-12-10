// The keeper: every KEEPER_INTERVAL_SEC, price each tokenized stock on Solana DEXs (Coingecko)
// and against the real stock (Finnhub or Pyth), and report both to the program. The program decides
// whether the breaker trips or clears. State changes are appended to data/incidents.jsonl.
//   npm run keeper        loop
//   npm run once          one pass (good for testing)
import fs from "node:fs";
import path from "node:path";
import { env, ROOT, need } from "./env.mjs";
import { connection, programId, loadKeypair, send, explainError, explorer } from "./chain.mjs";
import { ixReport, breakerPda, decodeBreaker } from "./program.mjs";
import { dexPrice } from "./coingecko.mjs";
import { referencePrices, requireProvider } from "./reference.mjs";

need("COINGECKO_API_KEY", env.cgKey);
const source = requireProvider();
const once = process.argv.includes("--once");
const conn = connection();
const pid = programId();
const kp = loadKeypair();
const syms = JSON.parse(fs.readFileSync(env.symbolsFile, "utf8"));
const logFile = path.join(ROOT, "data", "incidents.jsonl");
fs.mkdirSync(path.dirname(logFile), { recursive: true });

const ts = () => new Date().toISOString().replace("T", " ").slice(0, 19);

async function pass() {
  let refs;
  try {
    refs = await referencePrices(syms);
  } catch (e) {
    console.error(`${ts()} ✗ reference (${source}): ${e.message} — skipping this pass`);
    return;
  }
  for (const s of syms) {
    try {
      const ref = refs.get(s.ticker);
      const dex = await dexPrice(s.mint);
      if (!ref?.price || !dex.price) { console.warn(`${ts()} ${s.symbol}: missing price (ref ${ref?.price}, dex ${dex.price}) — not reported`); continue; }

      const pda = breakerPda(pid, s.mint);
      const before = await conn.getAccountInfo(pda);
      if (!before) { console.warn(`${ts()} ${s.symbol}: no breaker yet — run npm run add`); continue; }
      const prev = decodeBreaker(before.data);

      const sig = await send(conn, kp, [ixReport(pid, kp.publicKey, s.mint, dex.price, ref.price, ref.marketOpen)]);
      const now = decodeBreaker((await conn.getAccountInfo(pda)).data);
      const dev = (now.deviationBps / 100).toFixed(2);
      console.log(`${ts()} ${s.symbol.padEnd(8)} ${now.drill ? "DRILL" : now.status.padEnd(7)} dev ${dev.padStart(6)}%  dex $${dex.price.toFixed(2)} ref $${ref.price.toFixed(2)} ${ref.marketOpen ? "open" : "closed"}  liq $${Math.round(dex.liquidityUsd).toLocaleString()}`);

      if (prev.status !== now.status) {
        const ev = { at: new Date().toISOString(), symbol: s.symbol, from: prev.status, to: now.status, deviationBps: now.deviationBps, peakDeviationBps: now.peakDeviationBps, dexPrice: dex.price, refPrice: ref.price, marketOpen: ref.marketOpen, pools: dex.pools.slice(0, 3), tx: explorer(sig) };
        fs.appendFileSync(logFile, JSON.stringify(ev) + "\n");
        console.log(`${ts()} ⚑ ${s.symbol} ${prev.status} → ${now.status}  ${explorer(sig)}`);
      }
    } catch (e) {
      console.error(`${ts()} ✗ ${s.symbol}: ${explainError(e)}`);
    }
  }
}

console.log(`StockGuard keeper — ${syms.length} symbols, every ${env.intervalSec}s, reference ${source}, program ${pid.toBase58()}`);
await pass();
if (!once) setInterval(pass, env.intervalSec * 1000);
