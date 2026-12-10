// Minimal .env loader (no dependency). Values already in process.env win.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#") || !t.includes("=")) continue;
    const i = t.indexOf("=");
    const k = t.slice(0, i).trim();
    const v = t.slice(i + 1).trim().replace(/^["']|["']$/g, "");
    if (!(k in process.env)) process.env[k] = v;
  }
}

const num = (k, d) => (process.env[k] !== undefined && process.env[k] !== "" ? Number(process.env[k]) : d);

export const env = {
  rpc: process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com",
  programId: process.env.PROGRAM_ID || "",
  keypairPath: path.resolve(ROOT, process.env.KEYPAIR_PATH || "keys/keeper.json"),
  cgKey: process.env.COINGECKO_API_KEY || "",
  cgBase: process.env.COINGECKO_BASE || "https://pro-api.coingecko.com/api/v3",
  pythBase: process.env.PYTH_HERMES_URL || (process.env.PYTH_API_KEY ? "https://pyth.dourolabs.app/hermes" : "https://hermes.pyth.network"),
  pythKey: process.env.PYTH_API_KEY || "",
  finnhubKey: process.env.FINNHUB_API_KEY || "",
  tripBps: num("TRIP_BPS", 300),
  clearBps: num("CLEAR_BPS", 150),
  closedTripBps: num("CLOSED_TRIP_BPS", 500),
  minPoolLiquidityUsd: num("MIN_POOL_LIQUIDITY_USD", 5000),
  marketOpenMaxAgeSec: num("MARKET_OPEN_MAX_AGE_SEC", 180),
  intervalSec: num("KEEPER_INTERVAL_SEC", 60),
  maxSymbols: num("MAX_SYMBOLS", 8),
  symbolsFile: path.resolve(ROOT, process.env.SYMBOLS_FILE || "symbols.json"),
};

export function need(key, value) {
  if (!value) {
    console.error(`\n✗ ${key} is not set. Add it to keeper/.env (see .env.example).\n`);
    process.exit(1);
  }
  return value;
}
