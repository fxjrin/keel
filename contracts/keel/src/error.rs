use soroban_sdk::contracterror;

/// Codes start at 1201 so they never collide with Stellar Asset Contract, Reflector, Soroswap
/// or Aquarius codes surfacing from nested calls.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1201,
    InvalidMandate = 1202,
    InvalidVenue = 1203,
    Paused = 1204,
    UnknownVenue = 1205,
    InvalidAmount = 1206,
    PriceUnavailable = 1207,
    StaleOracle = 1208,
    QuoteDepeg = 1209,
    SourceGap = 1210,
    EmptyVenue = 1211,
    InsideBand = 1212,
    WrongSide = 1213,
    TradeCapExceeded = 1214,
    DailyCapExceeded = 1215,
    ShortOutput = 1216,
    Overshoot = 1217,
    ExecutionOutsideBand = 1218,
    Overflow = 1219,
    InputNotSpent = 1220,
}
