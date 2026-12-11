# StockGuard: an onchain circuit breaker for tokenized stocks on Solana

**Superteam × CoinGecko "Long Tail" · Trading & Financial Markets track**

Tokenized stocks (xStocks) trade 24/7 on Solana DEXs. The real stock trades 6.5 hours a day.
In thin pools, after hours, or when nobody arbitrages, the onchain price drifts away from the
real one, and whoever swaps, borrows against, or liquidates at that price takes the loss.

**We measured it.** On the night of Dec 9, 2026, **12 of the 39 xStocks** we could price on
Solana were trading **more than 3% away** from the real stock. Four of them by 13% to 26%.

Price trackers and alert bots **tell** you about the gap. **StockGuard stops the trade.**

- A Solana program keeps one **breaker** per tokenized stock.
- A keeper reports two prices: the xStock's DEX price (**CoinGecko onchain API**) and the real
  stock price plus "is the US market open?" (Finnhub).
- **The program decides, not the keeper.** It computes the gap onchain and trips at **3%**
  (**5%** when the market is closed). It clears only when the gap is back under **1.5%**
  (hysteresis, so it doesn't flap).
- Any app adds **one instruction**, `assert_healthy`, in front of its swap, loan or liquidation.
  If the breaker is tripped or its data is stale, Solana reverts **the whole transaction**.
- Every trip and clear is an onchain event, so the incident history is public and verifiable.

| | Tells you | Blocks the trade | Any app can use it | Verifiable history |
|---|:-:|:-:|:-:|:-:|
| Price trackers / dashboards | ✓ | | ✓ | |
| Alert bots | ✓ | | ✓ | |
| Oracles (price feeds) | price only | | ✓ | |
| A protocol's own internal guard | | ✓ | its own app only | |
| **StockGuard** | ✓ | **✓** | **✓** | **✓** |

## Proof it works (devnet, real data)

Program: [`o4taHeoSVHTTi3yZkhZJ91m8Fyg2w5JoiJpF66Luzvu`](https://explorer.solana.com/address/o4taHeoSVHTTi3yZkhZJ91m8Fyg2w5JoiJpF66Luzvu?cluster=devnet)

**12 breakers live**, fed every 60 s by a keeper running 24/7. Four tripped on **real** prices,
not drills:

| xStock | DEX price | Real stock | Gap | Pool liquidity | Trip transaction |
|---|--:|--:|--:|--:|---|
| MUx | $930.74 | $739.08 | **+25.9%** | $33k | [zHFAyX…](https://explorer.solana.com/tx/zHFAyXSqXB9v3VUFYjGuEj1FNNDi35JRkE5t1wwRBDUhSXD93MeUprCQZ9bH1mez4rFqUTLKdGerv59RKsuTbUB?cluster=devnet) |
| UBERx | $73.28 | $61.57 | **+19.0%** | $20k | [2ZuhjW…](https://explorer.solana.com/tx/2ZuhjWKUTBm2Xrt9qoWFErFtna2J3GLFhaeZPqJLapKsSBRr4MWdYVJch7SLC4FGt4Cii5LcjrmJuBcoQtMQ3SzV?cluster=devnet) |
| WMTx | $107.88 | $126.22 | **−14.5%** | $13k | [3A7RyE…](https://explorer.solana.com/tx/3A7RyEF26hWvFEaJZPDyncYsmDczFtDQLgqTwoJaKi7vm3uVt5KbehremQAqtKsVr7qtbfyCrYkCjkUKdPXze9do?cluster=devnet) |
| AMDx | $497.48 | $437.85 | **+13.6%** | $11k | [22S3hL…](https://explorer.solana.com/tx/22S3hLjcvePZaretJ3q3e4WGg537RSNftPsGovN4ALqWu1sQUVhxi5neax1xwC9Pbs4MxSQnwr8XTs6HCBTTAM9g?cluster=devnet) |

*Prices and gaps in the table are as of the trip (Dec 10, 03:58 UTC, i.e. Dec 9, 10:58 pm US Eastern). The live dashboard shows the current gap, which keeps changing because the real stocks move while these DEX prices stay frozen.*

These four stayed tripped through the next US trading session (Dec 10, market open, 3% rule):
their DEX prices did not move while the real stocks did. Thin pools that nobody arbitrages
quote stale prices. That is exactly the trade StockGuard exists to stop.

At the same time, the eight deep xStocks ($1.8M to $4.4M liquidity: NVDAx, CRCLx, SPYx, QQQx,
TSLAx, SPCXx, GOOGLx, GLDx) sat at **0.0% to 0.6%** from the real stock and stayed **CLEAR**.
The breaker separates the healthy markets from the broken ones; it does not cry wolf.

**A guarded trade, both ways** (same transaction shape, `assert_healthy` + a stand-in trade):

- MUx (tripped): ⛔ reverted onchain with `BreakerTripped (6000)` ·
  [5xhcry…](https://explorer.solana.com/tx/5xhcryYkGr25T2SN1UJqgTAHkfLPV3Mip54anLGpkDUPBA83U98XSLuJd8dgckTAQPEL7BH5DGsHaqZ46RBiNwHt?cluster=devnet)
- NVDAx (clear): ✅ executed ·
  [45DPhf…](https://explorer.solana.com/tx/45DPhf1XY5YBgMuyeARTBGztxdCJk8dPKM6ErucExFqtG1ZBJhXRJfJip28YQR1LzAXL9kgfGYWgDH5Uqvq7NRyF?cluster=devnet)

### The long tail, measured (Dec 9, 2026, US market closed)

`npm run discover` priced every xStock with a Solana mint and real liquidity against the real
stock. 39 were usable. **12 were more than 3% off:**

| xStock | Gap | | xStock | Gap | | xStock | Gap |
|---|--:|---|---|--:|---|---|--:|
| RIOTx | −30.2% | | UBERx | +19.0% | | TSMx | +6.8% |
| MUx | +25.9% | | WMTx | −14.5% | | PEPx | +3.7% |
| MRVLx | +25.5% | | AMDx | +13.6% | | MSTRx | −3.2% |
| DFDVx | +25.2% | | AMBRx | +11.2% | | STRCx | +11.0% |

Six more were skipped as **data problems** rather than real gaps (more than 50% off, e.g. a
stock split not yet reflected in the token, or a mispriced pool). StockGuard refuses to guard on
numbers it can't trust; see *Known limitations*.

## Demo

- Live dashboard: https://kailog-dev.github.io/stockguard-solana/ (reads the breakers straight from devnet)
  (live breaker state, incident log read from breaker accounts, and **Try the guard**, which
  simulates a guarded trade against live devnet state)
- Video (≤3 min): _link_

## How it works

```
 CoinGecko onchain API ──► DEX price (liquidity-weighted, outliers dropped)  ┐
                                                                             ├─► keeper ─► report(dex, ref, market_open)
 Finnhub ──► real stock price + US market open?                              ┘                   │
                                                                                                 ▼
                                                    StockGuard program: gap, trip / clear, events
                                                                                                 │
 your app:  [ assert_healthy(xStock) , swap / borrow / liquidate ]  ◄── reads breaker ───────────┘
            tripped or stale  →  whole transaction reverts
```

### How the CoinGecko API is used

| Endpoint | Used for |
|---|---|
| `GET /coins/list?include_platform=true` | Find every tokenized stock with a Solana mint (`keeper/src/coingecko.mjs`) |
| `GET /onchain/networks/solana/tokens/{mint}/pools` | Every DEX pool for that mint: price on our side of the pair, weighted by `reserve_in_usd` |

Getting one honest DEX price out of many pools is the hard part, so the keeper:

1. ignores pools under **$5k** liquidity,
2. takes the **liquidity-weighted median**,
3. drops any pool more than **25%** from that median (one broken pool can't move the reading),
4. writes the pools behind every trip into the incident log.

Before a symbol gets a breaker, discovery compares its DEX price with the real stock and skips
anything more than **50%** off as a data problem.

### How Solana is used

- Anchor program `programs/stockguard_breaker` with PDAs `["config"]` and `["breaker", mint]`.
- Instructions: `init_config`, `update_config`, `init_breaker`, `report` (keeper only),
  `set_drill` (admin; drills are flagged onchain so a test is never mistaken for a real incident),
  `assert_healthy(max_staleness_secs)` (anyone, read-only).
- `assert_healthy` errors: `BreakerTripped` (6000), `StaleData` (6001), `NoData` (6002).
- Solana's atomic transactions do the blocking: put `assert_healthy` first and nothing after it
  runs if the market is broken.
- `Tripped` / `Cleared` events and the breaker account itself (last trip, last clear, peak gap,
  trip count) give the dashboard its incident history with no backend.

## Integrate (one instruction)

```js
// breaker = PDA(["breaker", xStockMint], STOCKGUARD_PROGRAM_ID)
const guard = new TransactionInstruction({
  programId: STOCKGUARD_PROGRAM_ID,
  keys: [{ pubkey: breaker, isSigner: false, isWritable: false }],
  data: Buffer.concat([Buffer.from("ed1c496e3a118b2f", "hex"), u32le(300)]), // assert_healthy(300s)
});
tx.add(guard, ...swapInstructions);
```

From another Anchor program, the same check is one CPI before the trade logic.

## Run it

Requirements: Node 18+, the Solana CLI (for deploying), a browser.

1. **Build and deploy the program** (devnet)
   ```bash
   cargo build-sbf --arch v3          # devnet rejects the old v0 format
   solana program deploy target/deploy/stockguard_breaker.so --program-id keys/program.json
   ```
2. **Keeper**
   ```bash
   cd keeper
   npm install
   cp .env.example .env        # COINGECKO_API_KEY, FINNHUB_API_KEY, PROGRAM_ID, SOLANA_RPC_URL
   npm run keygen              # creates the keeper key; fund it with devnet SOL
   npm run discover            # prices every xStock vs the real stock, writes symbols.json
   npm run init                # Config: trip 3%, clear 1.5%, closed-market trip 5%
   npm run add                 # one breaker per symbol
   npm run keeper              # report every 60 s (npm run once for a single pass)
   ```
3. **See it block a trade**
   ```bash
   npm run status                    # which breakers are tripped
   npm run guard -- mux              # real devnet tx → reverts with BreakerTripped
   npm run guard -- nvdax            # goes through
   npm run drill -- on tslax         # force a trip for testing (flagged as a drill onchain)
   npm run drill -- off tslax
   ```
4. **Dashboard**: open `docs/index.html` on any static host (the program id is built in; override with `?program=<PROGRAM_ID>`).

Tests: `cd keeper && npm test` (account layouts checked against bytes produced by the Rust
structs, event and instruction discriminators, gap math, pool weighting and outlier removal,
reference-price parsing).

## Known limitations

- **Thin pools quote stale prices.** The four real trips are in $11k to $33k pools. That is the
  risk being guarded, but it also means a trip can last as long as nobody trades the pool.
- **Corporate actions.** Splits and dividend multipliers can create a permanent gap between a
  token and the plain stock (we saw ~10x gaps after a split). Today these are skipped at
  discovery; a per-asset multiplier is the next step.
- **Single keeper.** One key is admin and keeper in this demo. Production would use several
  reporters and a median, or verify the reference price onchain.
- **The DEX price is offchain data.** The keeper reports it, so the program trusts the keeper
  key for the inputs, but not for the decision.
- **Reference price.** Finnhub's free tier gives real-time US quotes and market status. Pyth is
  supported as an alternative source (`PYTH_API_KEY`).
- Devnet only for this submission.

## What was built for this hackathon

Everything in this repository was written during the hackathon window: the Solana program, the
keeper, the dashboard and the tests. An earlier StockGuard on Base (EVM) shares the idea and the
name but no code; this version moves the decision onchain and blocks the trade.

## Repository

```
programs/stockguard_breaker/   Anchor program (lib.rs)
keeper/                        Node keeper + CLI (discover, init, add, status, drill, keeper, guard)
docs/index.html                Static dashboard, reads everything from Solana
```

License: MIT
