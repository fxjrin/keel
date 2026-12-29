use soroban_sdk::{contractevent, contracttype, Address, Symbol, Vec};

/// A Reflector feed and the symbol read from it as `Asset::Other(symbol)`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Feed {
    pub oracle: Address,
    pub symbol: Symbol,
}

/// Optional second source for the coin's own USD price, compared against the FX feed.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum CrossFeed {
    Off,
    On(Feed),
}

/// An allowlisted constant-product pool holding exactly the mandate's coin and quote.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Venue {
    Soroswap(Address),
    AquariusCp(Address),
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Side {
    /// The treasury pays quote and receives coin. Allowed only below the band.
    Buy = 0,
    /// The treasury pays coin and receives quote. Allowed only above the band.
    Sell = 1,
}

/// Rules a treasury grants to every keeper. Prices are in quote per coin; caps are in quote
/// units; both tokens use 7 decimals and every feed 14.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mandate {
    pub treasury: Address,
    pub coin: Address,
    pub quote: Address,
    /// USD price of the coin's currency, for example Reflector FX `EUR`.
    pub fx_feed: Feed,
    /// USD price of the quote asset, for example Reflector CEX `USDC`.
    pub quote_feed: Feed,
    pub cross_feed: CrossFeed,
    pub max_age_s: u64,
    pub max_source_gap_bps: u32,
    /// Largest distance of the quote price from 1.0; `None` for a quote that is not a dollar.
    pub quote_depeg_bps: Option<u32>,
    pub band_bps: u32,
    /// Band from Friday 21:00 to Sunday 23:00 UTC, while FX markets are closed.
    pub weekend_band_bps: u32,
    pub max_trade_quote: i128,
    /// Spend limit per UTC calendar day.
    pub daily_cap_quote: i128,
    pub keeper_share_bps: u32,
    pub keeper_cap_quote: i128,
    pub venues: Vec<Venue>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateState {
    pub paused: bool,
    /// UTC day number (`timestamp / 86_400`) that `spent_quote` belongs to.
    pub day: u64,
    pub spent_quote: i128,
}

/// Result of one rebalance. `fair` is scaled by 1e14; `edge` is in quote units; `bounty` is in
/// the asset the treasury received.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub amount_in: i128,
    pub amount_out: i128,
    pub fair: i128,
    pub s0_bps: i128,
    pub s1_bps: i128,
    pub edge: i128,
    pub bounty: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VenueStatus {
    pub venue: Venue,
    pub fair: i128,
    pub spot: i128,
    pub deviation_bps: i128,
    pub band_bps: u32,
    pub reserve_coin: i128,
    pub reserve_quote: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Rebalanced {
    #[topic]
    pub id: u32,
    pub venue: u32,
    pub side: Side,
    pub amount_in: i128,
    pub amount_out: i128,
    pub fair: i128,
    pub s0_bps: i128,
    pub s1_bps: i128,
    pub edge: i128,
    pub bounty: i128,
    pub keeper: Address,
}

/// Emitted by `set_mandate` and `update_mandate`.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateSet {
    #[topic]
    pub id: u32,
    pub treasury: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandatePaused {
    #[topic]
    pub id: u32,
    pub paused: bool,
}
