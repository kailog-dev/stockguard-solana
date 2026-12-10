use anchor_lang::{AccountSerialize, Discriminator};
use stockguard_breaker::{Breaker, Config};
use anchor_lang::prelude::Pubkey;

#[test]
fn dump_layout() {
    let b = Breaker {
        mint: Pubkey::new_from_array([7u8; 32]),
        symbol: *b"TSLAx\0\0\0\0\0\0\0",
        status: 1, drill: true, market_open: false,
        deviation_bps: -771, peak_deviation_bps: 771,
        dex_price_e6: 412_345_678, ref_price_e6: 446_789_000,
        updated_at: 1_765_300_000, last_trip_at: 1_765_200_000, last_clear_at: 1_765_100_000,
        trip_count: 3, bump: 254,
    };
    let mut v = Vec::new();
    b.try_serialize(&mut v).unwrap();
    println!("BREAKER_HEX={}", hex(&v));
    let c = Config { admin: Pubkey::new_from_array([1u8;32]), keeper: Pubkey::new_from_array([2u8;32]), trip_bps: 300, clear_bps: 150, closed_trip_bps: 500, bump: 255 };
    let mut w = Vec::new();
    c.try_serialize(&mut w).unwrap();
    println!("CONFIG_HEX={}", hex(&w));
    println!("DISC_BREAKER={}", hex(&Breaker::DISCRIMINATOR));
}
fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{:02x}", x)).collect() }
