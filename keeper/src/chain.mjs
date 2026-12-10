// Solana connection, local keypair and transaction helpers.
import fs from "node:fs";
import path from "node:path";
import { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { env, need } from "./env.mjs";
import { ERRORS } from "./program.mjs";

export const connection = () => new Connection(env.rpc, "confirmed");
export const programId = () => new PublicKey(need("PROGRAM_ID", env.programId));

export function loadKeypair() {
  if (!fs.existsSync(env.keypairPath)) {
    console.error(`\n✗ Keypair not found at ${env.keypairPath}. Run: npm run keygen\n`);
    process.exit(1);
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(env.keypairPath, "utf8"))));
}

export function createKeypair() {
  if (fs.existsSync(env.keypairPath)) return { kp: loadKeypair(), created: false };
  const kp = Keypair.generate();
  fs.mkdirSync(path.dirname(env.keypairPath), { recursive: true });
  fs.writeFileSync(env.keypairPath, JSON.stringify(Array.from(kp.secretKey)), { mode: 0o600 });
  return { kp, created: true };
}

export async function send(conn, payer, ixs) {
  const tx = new Transaction().add(...ixs);
  return sendAndConfirmTransaction(conn, tx, [payer], { commitment: "confirmed" });
}

/** Turn an Anchor custom error into a readable name. */
export function explainError(e) {
  const s = String(e?.message || e);
  const m = s.match(/custom program error: 0x([0-9a-f]+)/i) || s.match(/"Custom":(\d+)/);
  if (!m) return s;
  const code = m[0].includes("0x") ? parseInt(m[1], 16) : Number(m[1]);
  return ERRORS[code] ? `${ERRORS[code]} (${code})` : s;
}

export const explorer = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
