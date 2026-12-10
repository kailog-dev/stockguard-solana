// Instruction encoders, account decoders and PDAs for the stockguard_breaker program.
// Anchor layout is encoded by hand (Borsh, little-endian) so the keeper only needs web3.js.
import { createHash } from "node:crypto";
import { PublicKey, TransactionInstruction, SystemProgram } from "@solana/web3.js";

const disc = (ns, name) => createHash("sha256").update(`${ns}:${name}`).digest().subarray(0, 8);

export const IX = {
  initConfig: disc("global", "init_config"),
  updateConfig: disc("global", "update_config"),
  initBreaker: disc("global", "init_breaker"),
  report: disc("global", "report"),
  setDrill: disc("global", "set_drill"),
  assertHealthy: disc("global", "assert_healthy"),
};
export const ACC = { Config: disc("account", "Config"), Breaker: disc("account", "Breaker") };
export const EVT = { Tripped: disc("event", "Tripped"), Cleared: disc("event", "Cleared") };

export const ERRORS = { 6000: "BreakerTripped", 6001: "StaleData", 6002: "NoData", 6003: "BadPrice", 6004: "BadThresholds" };

export const configPda = (programId) => PublicKey.findProgramAddressSync([Buffer.from("config")], programId)[0];
export const breakerPda = (programId, mint) =>
  PublicKey.findProgramAddressSync([Buffer.from("breaker"), new PublicKey(mint).toBuffer()], programId)[0];

const u16 = (v) => { const b = Buffer.alloc(2); b.writeUInt16LE(v); return b; };
const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
const u64 = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };
const bool = (v) => Buffer.from([v ? 1 : 0]);

export function symbolBytes(sym) {
  const b = Buffer.alloc(12);
  Buffer.from(String(sym).slice(0, 12), "utf8").copy(b);
  return b;
}

export const toE6 = (usd) => BigInt(Math.round(Number(usd) * 1e6));

export function ixInitConfig(programId, admin, keeper, tripBps, clearBps, closedTripBps) {
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: configPda(programId), isSigner: false, isWritable: true },
      { pubkey: admin, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([IX.initConfig, new PublicKey(keeper).toBuffer(), u16(tripBps), u16(clearBps), u16(closedTripBps)]),
  });
}

export function ixInitBreaker(programId, admin, mint, symbol) {
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: configPda(programId), isSigner: false, isWritable: false },
      { pubkey: breakerPda(programId, mint), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(mint), isSigner: false, isWritable: false },
      { pubkey: admin, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([IX.initBreaker, symbolBytes(symbol)]),
  });
}

export function ixReport(programId, keeper, mint, dexPriceUsd, refPriceUsd, marketOpen) {
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: configPda(programId), isSigner: false, isWritable: false },
      { pubkey: breakerPda(programId, mint), isSigner: false, isWritable: true },
      { pubkey: keeper, isSigner: true, isWritable: false },
    ],
    data: Buffer.concat([IX.report, u64(toE6(dexPriceUsd)), u64(toE6(refPriceUsd)), bool(marketOpen)]),
  });
}

export function ixSetDrill(programId, admin, mint, on) {
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: configPda(programId), isSigner: false, isWritable: false },
      { pubkey: breakerPda(programId, mint), isSigner: false, isWritable: true },
      { pubkey: admin, isSigner: true, isWritable: false },
    ],
    data: Buffer.concat([IX.setDrill, bool(on)]),
  });
}

/** The guard any app puts in front of a swap / loan. */
export function ixAssertHealthy(programId, mint, maxStalenessSecs = 300) {
  return new TransactionInstruction({
    programId,
    keys: [{ pubkey: breakerPda(programId, mint), isSigner: false, isWritable: false }],
    data: Buffer.concat([IX.assertHealthy, u32(maxStalenessSecs)]),
  });
}

export function decodeConfig(data) {
  const d = Buffer.from(data);
  if (!d.subarray(0, 8).equals(ACC.Config)) throw new Error("not a Config account");
  return {
    admin: new PublicKey(d.subarray(8, 40)).toBase58(),
    keeper: new PublicKey(d.subarray(40, 72)).toBase58(),
    tripBps: d.readUInt16LE(72),
    clearBps: d.readUInt16LE(74),
    closedTripBps: d.readUInt16LE(76),
  };
}

export function decodeBreaker(data) {
  const d = Buffer.from(data);
  if (!d.subarray(0, 8).equals(ACC.Breaker)) throw new Error("not a Breaker account");
  return {
    mint: new PublicKey(d.subarray(8, 40)).toBase58(),
    symbol: d.subarray(40, 52).toString("utf8").replace(/\0+$/, ""),
    status: d[52] === 1 ? "TRIPPED" : "CLEAR",
    drill: d[53] === 1,
    marketOpen: d[54] === 1,
    deviationBps: d.readInt32LE(55),
    peakDeviationBps: d.readUInt32LE(59),
    dexPrice: Number(d.readBigUInt64LE(63)) / 1e6,
    refPrice: Number(d.readBigUInt64LE(71)) / 1e6,
    updatedAt: Number(d.readBigInt64LE(79)),
    lastTripAt: Number(d.readBigInt64LE(87)),
    lastClearAt: Number(d.readBigInt64LE(95)),
    tripCount: d.readUInt32LE(103),
  };
}

/** Same rule as the program (used by tests and the dry-run preview). */
export function deviationBps(dexE6, refE6) {
  const dev = ((BigInt(dexE6) - BigInt(refE6)) * 10000n) / BigInt(refE6);
  return Number(dev);
}
