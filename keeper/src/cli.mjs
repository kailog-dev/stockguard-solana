// Admin CLI.
//   npm run keygen                 create keys/keeper.json (admin + keeper for the demo)
//   npm run init                   create the Config account with thresholds from .env
//   npm run add                    create one Breaker per symbol in symbols.json
//   npm run status                 print every breaker
//   npm run drill -- on TSLAx      force a breaker down (flagged as DRILL onchain)
//   npm run drill -- off TSLAx
//   npm run pick -- mux uberx      add symbols from the last discover scan (data/candidates.json)
//   npm run balance                show the wallet address and devnet balance
//   npm run send -- <ADDRESS> 2    send devnet SOL from the keeper wallet (e.g. to the Playground wallet)
import fs from "node:fs";
import path from "node:path";
import { LAMPORTS_PER_SOL, PublicKey, SystemProgram } from "@solana/web3.js";
import { env } from "./env.mjs";
import { connection, programId, loadKeypair, createKeypair, send, explorer, explainError } from "./chain.mjs";
import { ixInitConfig, ixInitBreaker, ixSetDrill, configPda, breakerPda, decodeConfig, decodeBreaker } from "./program.mjs";

const [cmd, ...args] = process.argv.slice(2);
const symbols = () => {
  if (!fs.existsSync(env.symbolsFile)) { console.error("✗ symbols.json missing. Run: npm run discover"); process.exit(1); }
  return JSON.parse(fs.readFileSync(env.symbolsFile, "utf8"));
};

async function main() {
  if (cmd === "pick") {
    const cache = path.join(path.dirname(env.symbolsFile), "data", "candidates.json");
    if (!fs.existsSync(cache)) { console.error("✗ No scan cached. Run: npm run discover"); process.exit(1); }
    const { candidates } = JSON.parse(fs.readFileSync(cache, "utf8"));
    const current = fs.existsSync(env.symbolsFile) ? JSON.parse(fs.readFileSync(env.symbolsFile, "utf8")) : [];
    for (const want of args) {
      const c = candidates.find((x) => x.symbol.toLowerCase() === want.toLowerCase() || x.ticker.toLowerCase() === want.toLowerCase());
      if (!c) { console.log(`  ? ${want}: not in the last scan`); continue; }
      if (current.some((x) => x.mint === c.mint)) { console.log(`  = ${c.symbol} already tracked`); continue; }
      current.push(c);
      console.log(`  + ${c.symbol} (gap ${(c.gap * 100).toFixed(1)}% at scan, liq $${c.liquidityUsd.toLocaleString()})`);
    }
    fs.writeFileSync(env.symbolsFile, JSON.stringify(current, null, 2));
    console.log(`symbols.json now tracks ${current.length}. Next: npm run add`);
    return;
  }

  if (cmd === "keygen") {
    const { kp, created } = createKeypair();
    console.log(`${created ? "Created" : "Already exists"}: ${env.keypairPath}`);
    console.log(`Address: ${kp.publicKey.toBase58()}`);
    console.log("Fund it with devnet SOL: https://faucet.solana.com (paste the address, pick Devnet).");
    return;
  }

  const conn = connection();
  const kp = loadKeypair();

  if (cmd === "balance") {
    const bal = await conn.getBalance(kp.publicKey);
    console.log(`${kp.publicKey.toBase58()}  ${(bal / LAMPORTS_PER_SOL).toFixed(4)} SOL (${env.rpc.split("?")[0]})`);
    return;
  }

  if (cmd === "send") {
    const [to, amt] = args;
    if (!to || !(Number(amt) > 0)) { console.error("usage: npm run send -- <ADDRESS> <SOL>"); process.exit(1); }
    const lamports = Math.round(Number(amt) * LAMPORTS_PER_SOL);
    const sig = await send(conn, kp, [SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: new PublicKey(to), lamports })]);
    console.log(`✓ Sent ${amt} SOL to ${to}\n  ${explorer(sig)}`);
    return;
  }

  const pid = programId();

  if (cmd === "init") {
    const bal = await conn.getBalance(kp.publicKey);
    console.log(`Wallet ${kp.publicKey.toBase58()} balance: ${(bal / LAMPORTS_PER_SOL).toFixed(3)} SOL (devnet)`);
    if (await conn.getAccountInfo(configPda(pid))) return console.log("Config already exists.");
    const sig = await send(conn, kp, [ixInitConfig(pid, kp.publicKey, kp.publicKey, env.tripBps, env.clearBps, env.closedTripBps)]);
    console.log(`✓ Config created (trip ${env.tripBps} bps open / ${env.closedTripBps} bps closed, clear ${env.clearBps} bps)\n  ${explorer(sig)}`);
    return;
  }

  if (cmd === "add") {
    for (const s of symbols()) {
      if (await conn.getAccountInfo(breakerPda(pid, s.mint))) { console.log(`  = ${s.symbol} exists`); continue; }
      const sig = await send(conn, kp, [ixInitBreaker(pid, kp.publicKey, s.mint, s.symbol)]);
      console.log(`  ✓ ${s.symbol} breaker ${breakerPda(pid, s.mint).toBase58()}\n    ${explorer(sig)}`);
    }
    return;
  }

  if (cmd === "status") {
    const c = await conn.getAccountInfo(configPda(pid));
    if (c) console.log("Config:", decodeConfig(c.data));
    for (const s of symbols()) {
      const a = await conn.getAccountInfo(breakerPda(pid, s.mint));
      if (!a) { console.log(`  ${s.symbol}: no breaker`); continue; }
      const b = decodeBreaker(a.data);
      const age = b.updatedAt ? `${Math.round(Date.now() / 1000 - b.updatedAt)}s ago` : "never";
      console.log(`  ${b.symbol.padEnd(8)} ${b.drill ? "DRILL" : b.status}  dev ${(b.deviationBps / 100).toFixed(2)}%  dex $${b.dexPrice.toFixed(2)} ref $${b.refPrice.toFixed(2)}  ${b.marketOpen ? "open" : "closed"}  trips ${b.tripCount}  updated ${age}`);
    }
    return;
  }

  if (cmd === "drill") {
    const [onoff, sym] = args;
    const s = symbols().find((x) => x.symbol.toLowerCase() === String(sym).toLowerCase());
    if (!s || !["on", "off"].includes(onoff)) { console.error("usage: npm run drill -- on|off SYMBOL"); process.exit(1); }
    const sig = await send(conn, kp, [ixSetDrill(pid, kp.publicKey, s.mint, onoff === "on")]);
    console.log(`✓ Drill ${onoff} for ${s.symbol}\n  ${explorer(sig)}`);
    return;
  }

  console.log("commands: pick SYMBOLS… | keygen | balance | send ADDRESS SOL | init | add | status | drill on|off SYMBOL");
}

main().catch((e) => { console.error("✗", explainError(e)); process.exit(1); });
