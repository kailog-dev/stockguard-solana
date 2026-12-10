import test from "node:test";
import assert from "node:assert/strict";
import { decodeBreaker, decodeConfig, deviationBps, ACC, IX } from "../src/program.mjs";

// Bytes produced by the Rust program's own serializer (programs/stockguard_breaker/tests/layout.rs).
const BREAKER_HEX = "bf7c99c85d3a0eff070707070707070707070707070707070707070707070707070707070707070754534c417800000000000000010100fdfcffff030300004ee59318000000008875a11a00000000205738690000000080d0366900000000e04935690000000003000000fe";
const CONFIG_HEX = "9b0caae01efacc82010101010101010101010101010101010101010101010101010101010101010102020202020202020202020202020202020202020202020202020202020202022c019600f401ff";

test("Breaker layout matches the Rust serializer", () => {
  const b = decodeBreaker(Buffer.from(BREAKER_HEX, "hex"));
  assert.equal(b.symbol, "TSLAx");
  assert.equal(b.status, "TRIPPED");
  assert.equal(b.drill, true);
  assert.equal(b.marketOpen, false);
  assert.equal(b.deviationBps, -771);
  assert.equal(b.peakDeviationBps, 771);
  assert.equal(b.dexPrice, 412.345678);
  assert.equal(b.refPrice, 446.789);
  assert.equal(b.updatedAt, 1765300000);
  assert.equal(b.lastTripAt, 1765200000);
  assert.equal(b.lastClearAt, 1765100000);
  assert.equal(b.tripCount, 3);
});

test("Config layout matches the Rust serializer", () => {
  const c = decodeConfig(Buffer.from(CONFIG_HEX, "hex"));
  assert.deepEqual([c.tripBps, c.clearBps, c.closedTripBps], [300, 150, 500]);
});

test("discriminators are 8 bytes and distinct", () => {
  const all = [...Object.values(IX), ...Object.values(ACC)].map((b) => b.toString("hex"));
  assert.equal(new Set(all).size, all.length);
  assert.equal(ACC.Breaker.toString("hex"), "bf7c99c85d3a0eff");
});

test("deviation math mirrors the program (truncates toward zero)", () => {
  assert.equal(deviationBps(412_345_678n, 446_789_000n), -770); // -770.9 -> -770
  assert.equal(deviationBps(103_000_000n, 100_000_000n), 300);
});
