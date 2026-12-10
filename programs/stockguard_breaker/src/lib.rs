//! StockGuard Breaker — an onchain circuit breaker for tokenized stocks on Solana.
//!
//! A keeper reports two prices per tokenized stock: the DEX price (from Coingecko onchain
//! data) and the reference price of the real stock. The *program* — not the keeper — computes
//! the deviation and decides whether the breaker trips or clears, using thresholds that are
//! public in the Config account. Any app can then add one `assert_healthy` instruction in
//! front of a swap or a loan: while the breaker is tripped (or the data is stale) the whole
//! transaction reverts.

use anchor_lang::prelude::*;

declare_id!("o4taHeoSVHTTi3yZkhZJ91m8Fyg2w5JoiJpF66Luzvu");

const BPS: i128 = 10_000;

#[program]
pub mod stockguard_breaker {
    use super::*;

    /// One-time setup. The signer becomes admin; `keeper` is the key allowed to report prices.
    pub fn init_config(
        ctx: Context<InitConfig>,
        keeper: Pubkey,
        trip_bps: u16,
        clear_bps: u16,
        closed_trip_bps: u16,
    ) -> Result<()> {
        require!(clear_bps < trip_bps && trip_bps <= closed_trip_bps, GuardError::BadThresholds);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.keeper = keeper;
        c.trip_bps = trip_bps;
        c.clear_bps = clear_bps;
        c.closed_trip_bps = closed_trip_bps;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    /// Admin can rotate the keeper key or change thresholds.
    pub fn update_config(
        ctx: Context<AdminOnly>,
        keeper: Pubkey,
        trip_bps: u16,
        clear_bps: u16,
        closed_trip_bps: u16,
    ) -> Result<()> {
        require!(clear_bps < trip_bps && trip_bps <= closed_trip_bps, GuardError::BadThresholds);
        let c = &mut ctx.accounts.config;
        c.keeper = keeper;
        c.trip_bps = trip_bps;
        c.clear_bps = clear_bps;
        c.closed_trip_bps = closed_trip_bps;
        Ok(())
    }

    /// Register a tokenized stock mint (one breaker PDA per mint).
    pub fn init_breaker(ctx: Context<InitBreaker>, symbol: [u8; 12]) -> Result<()> {
        let b = &mut ctx.accounts.breaker;
        b.mint = ctx.accounts.mint.key();
        b.symbol = symbol;
        b.bump = ctx.bumps.breaker;
        Ok(())
    }

    /// Keeper reports prices (6 decimals, USD). The program computes the deviation and
    /// applies the trip / clear rule with hysteresis.
    pub fn report(
        ctx: Context<Report>,
        dex_price_e6: u64,
        ref_price_e6: u64,
        market_open: bool,
    ) -> Result<()> {
        require!(dex_price_e6 > 0 && ref_price_e6 > 0, GuardError::BadPrice);
        let cfg = &ctx.accounts.config;
        let now = Clock::get()?.unix_timestamp;
        let b = &mut ctx.accounts.breaker;

        let dev = ((dex_price_e6 as i128 - ref_price_e6 as i128) * BPS / ref_price_e6 as i128)
            .clamp(i32::MIN as i128, i32::MAX as i128) as i32;
        let abs = dev.unsigned_abs();
        let threshold = if market_open { cfg.trip_bps } else { cfg.closed_trip_bps } as u32;

        b.dex_price_e6 = dex_price_e6;
        b.ref_price_e6 = ref_price_e6;
        b.deviation_bps = dev;
        b.market_open = market_open;
        b.updated_at = now;

        if b.drill {
            return Ok(()); // a drill holds the breaker down until the admin ends it
        }
        if b.status == STATUS_CLEAR && abs >= threshold {
            b.status = STATUS_TRIPPED;
            b.last_trip_at = now;
            b.trip_count = b.trip_count.saturating_add(1);
            b.peak_deviation_bps = abs;
            emit!(Tripped { mint: b.mint, deviation_bps: dev, market_open, at: now, drill: false });
        } else if b.status == STATUS_TRIPPED {
            if abs > b.peak_deviation_bps {
                b.peak_deviation_bps = abs;
            }
            if abs <= cfg.clear_bps as u32 {
                b.status = STATUS_CLEAR;
                b.last_clear_at = now;
                emit!(Cleared {
                    mint: b.mint,
                    deviation_bps: dev,
                    peak_deviation_bps: b.peak_deviation_bps,
                    tripped_for_secs: now.saturating_sub(b.last_trip_at),
                    at: now,
                });
            }
        }
        Ok(())
    }

    /// Admin-only drill: force the breaker down (or release it) to demo the guard.
    /// Drills are flagged onchain so nobody can mistake them for real incidents.
    pub fn set_drill(ctx: Context<AdminBreaker>, on: bool) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let b = &mut ctx.accounts.breaker;
        b.drill = on;
        if on {
            b.status = STATUS_TRIPPED;
            b.last_trip_at = now;
            emit!(Tripped { mint: b.mint, deviation_bps: b.deviation_bps, market_open: b.market_open, at: now, drill: true });
        } else {
            b.status = STATUS_CLEAR;
            b.last_clear_at = now;
        }
        Ok(())
    }

    /// The guard. Put this instruction in front of a swap, loan or liquidation in the same
    /// transaction. It fails (and so the whole transaction reverts) when the breaker is tripped
    /// or when the keeper's data is older than `max_staleness_secs`.
    pub fn assert_healthy(ctx: Context<AssertHealthy>, max_staleness_secs: u32) -> Result<()> {
        let b = &ctx.accounts.breaker;
        let now = Clock::get()?.unix_timestamp;
        require!(b.updated_at > 0, GuardError::NoData);
        require!(
            now.saturating_sub(b.updated_at) <= max_staleness_secs as i64,
            GuardError::StaleData
        );
        require!(b.status == STATUS_CLEAR, GuardError::BreakerTripped);
        Ok(())
    }
}

pub const STATUS_CLEAR: u8 = 0;
pub const STATUS_TRIPPED: u8 = 1;

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub keeper: Pubkey,
    pub trip_bps: u16,
    pub clear_bps: u16,
    pub closed_trip_bps: u16,
    pub bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Breaker {
    pub mint: Pubkey,
    pub symbol: [u8; 12],
    pub status: u8,
    pub drill: bool,
    pub market_open: bool,
    pub deviation_bps: i32,
    pub peak_deviation_bps: u32,
    pub dex_price_e6: u64,
    pub ref_price_e6: u64,
    pub updated_at: i64,
    pub last_trip_at: i64,
    pub last_clear_at: i64,
    pub trip_count: u32,
    pub bump: u8,
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(init, payer = admin, space = 8 + Config::INIT_SPACE, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct InitBreaker<'info> {
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = admin,
        space = 8 + Breaker::INIT_SPACE,
        seeds = [b"breaker", mint.key().as_ref()],
        bump
    )]
    pub breaker: Account<'info, Breaker>,
    /// CHECK: only used as a PDA seed; the mint lives on mainnet and need not exist here.
    pub mint: UncheckedAccount<'info>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Report<'info> {
    #[account(seeds = [b"config"], bump = config.bump, has_one = keeper)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"breaker", breaker.mint.as_ref()], bump = breaker.bump)]
    pub breaker: Account<'info, Breaker>,
    pub keeper: Signer<'info>,
}

#[derive(Accounts)]
pub struct AdminBreaker<'info> {
    #[account(seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"breaker", breaker.mint.as_ref()], bump = breaker.bump)]
    pub breaker: Account<'info, Breaker>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct AssertHealthy<'info> {
    #[account(seeds = [b"breaker", breaker.mint.as_ref()], bump = breaker.bump)]
    pub breaker: Account<'info, Breaker>,
}

#[event]
pub struct Tripped {
    pub mint: Pubkey,
    pub deviation_bps: i32,
    pub market_open: bool,
    pub at: i64,
    pub drill: bool,
}

#[event]
pub struct Cleared {
    pub mint: Pubkey,
    pub deviation_bps: i32,
    pub peak_deviation_bps: u32,
    pub tripped_for_secs: i64,
    pub at: i64,
}

#[error_code]
pub enum GuardError {
    #[msg("Breaker is tripped: the tokenized stock is off its reference price")]
    BreakerTripped,
    #[msg("Breaker data is stale")]
    StaleData,
    #[msg("Breaker has no data yet")]
    NoData,
    #[msg("Prices must be positive")]
    BadPrice,
    #[msg("Thresholds must satisfy clear < trip <= closed_trip")]
    BadThresholds,
}
