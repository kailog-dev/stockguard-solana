// Show the guard working: send a "trade" transaction that starts with assert_healthy.
// If the breaker is tripped the whole transaction reverts.
//   npm run guard -- TSLAx            real devnet transaction
//   npm run guard -- TSLAx --simulate simulate only (no fee)
//
// In a real app the stand-in "trade" below is replaced by the swap / loan instruction (e.g. a Jupiter swap).
// The stand-in is a 1-lamport self-transfer: it always succeeds on its own, so if the transaction fails,
// the guard is what stopped it.
import fs from "node:fs";
import { SystemProgram, Transaction } from "@solana/web3.js";
import { env } from "./env.mjs";
import { connection, programId, loadKeypair, explainError, explorer } from "./chain.mjs";
import { ixAssertHealthy } from "./program.mjs";

const [sym] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const simulate = process.argv.includes("--simulate");
const syms = JSON.parse(fs.readFileSync(env.symbolsFile, "utf8"));
const s = syms.find((x) => x.symbol.toLowerCase() === String(sym).toLowerCase());
if (!s) { console.error(`usage: npm run guard -- SYMBOL [--simulate]  (symbols: ${syms.map((x) => x.symbol).join(", ")})`); process.exit(1); }

const conn = connection();
const pid = programId();
const kp = loadKeypair();
const tradeIx = SystemProgram.transfer({ fromPubkey: kp.publicKey, toPubkey: kp.publicKey, lamports: 1 });
const tx = new Transaction().add(ixAssertHealthy(pid, s.mint, 300), tradeIx);
tx.feePayer = kp.publicKey;
tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
tx.sign(kp);

if (simulate) {
  const r = await conn.simulateTransaction(tx);
  if (r.value.err) console.log(`⛔ Trade would REVERT: ${explainError(JSON.stringify(r.value.err)) || JSON.stringify(r.value.err)}`);
  else console.log(`✅ Trade would go through — ${s.symbol} breaker is CLEAR`);
  (r.value.logs || []).filter((l) => l.includes("Error") || l.includes("AnchorError")).forEach((l) => console.log("   " + l));
} else {
  try {
    const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
    const conf = await conn.confirmTransaction(sig, "confirmed");
    if (conf.value.err) console.log(`⛔ Trade REVERTED onchain: ${explainError(JSON.stringify(conf.value.err))}\n   ${explorer(sig)}`);
    else console.log(`✅ Trade executed — breaker CLEAR\n   ${explorer(sig)}`);
  } catch (e) {
    console.log(`⛔ ${explainError(e)}`);
  }
}
