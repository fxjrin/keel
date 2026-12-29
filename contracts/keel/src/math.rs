use crate::Error;

/// Reflector price scale (14 decimals).
pub(crate) const PRICE_SCALE: i128 = 100_000_000_000_000;
pub(crate) const BPS: i128 = 10_000;
pub(crate) const DAY_S: u64 = 86_400;
const WEEK_S: u64 = 7 * DAY_S;
// Unix time 0 was a Thursday, so each epoch-aligned week reaches Friday 21:00 UTC after 1 d 21 h
const WEEKEND_START_S: u64 = DAY_S + 21 * 3_600;
// to Sunday 23:00 UTC: FX reopens at 22:00 UTC in winter, plus an hour for the feed to catch up
const WEEKEND_LEN_S: u64 = 2 * DAY_S + 2 * 3_600;

pub(crate) fn mul_div_floor(a: i128, b: i128, divisor: i128) -> Result<i128, Error> {
    a.checked_mul(b)
        .and_then(|product| product.checked_div_euclid(divisor))
        .ok_or(Error::Overflow)
}

pub(crate) fn mul_div_ceil(a: i128, b: i128, divisor: i128) -> Result<i128, Error> {
    a.checked_mul(b)
        .and_then(i128::checked_neg)
        .and_then(|negated| negated.checked_div_euclid(divisor))
        .and_then(i128::checked_neg)
        .ok_or(Error::Overflow)
}

pub(crate) fn mul(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_mul(b).ok_or(Error::Overflow)
}

pub(crate) fn sub(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_sub(b).ok_or(Error::Overflow)
}

/// True from Friday 21:00:00 UTC up to, not including, Sunday 23:00:00 UTC.
pub(crate) fn is_weekend(timestamp: u64) -> bool {
    (timestamp % WEEK_S + WEEK_S - WEEKEND_START_S) % WEEK_S < WEEKEND_LEN_S
}

/// Signed distance of `quote / coin` from `fair`, in basis points, truncated toward zero.
pub(crate) fn deviation_bps(quote: i128, coin: i128, fair: i128) -> Result<i128, Error> {
    let spot = mul(quote, PRICE_SCALE)?;
    let at_fair = mul(fair, coin)?;
    mul(sub(spot, at_fair)?, BPS)?
        .checked_div(at_fair)
        .ok_or(Error::Overflow)
}

#[cfg(test)]
mod test {
    use super::*;

    const FRIDAY_2100: u64 = 1_797_627_600;
    const SUNDAY_2300: u64 = FRIDAY_2100 + 2 * 86_400 + 2 * 3_600;

    #[test]
    fn mul_div_rounds_down_and_up() {
        assert_eq!(mul_div_floor(7, 3, 2), Ok(10));
        assert_eq!(mul_div_ceil(7, 3, 2), Ok(11));
        assert_eq!(mul_div_floor(6, 3, 2), Ok(9));
        assert_eq!(mul_div_ceil(6, 3, 2), Ok(9));
        assert_eq!(mul_div_floor(-7, 3, 2), Ok(-11));
        assert_eq!(mul_div_ceil(-7, 3, 2), Ok(-10));
    }

    #[test]
    fn mul_div_overflow_is_an_error() {
        assert_eq!(mul_div_floor(i128::MAX, 2, 3), Err(Error::Overflow));
        assert_eq!(mul_div_ceil(i128::MAX, 2, 3), Err(Error::Overflow));
        assert_eq!(mul_div_floor(1, 1, 0), Err(Error::Overflow));
    }

    #[test]
    fn weekend_runs_friday_2100_to_sunday_2300_utc() {
        assert!(!is_weekend(FRIDAY_2100 - 1));
        assert!(is_weekend(FRIDAY_2100));
        assert!(is_weekend(FRIDAY_2100 + 86_400));
        // Sunday 22:00, when FX trading reopens in winter
        assert!(is_weekend(SUNDAY_2300 - 3_600));
        assert!(is_weekend(SUNDAY_2300 - 1));
        assert!(!is_weekend(SUNDAY_2300));
        assert!(!is_weekend(FRIDAY_2100 - 2 * 86_400));
        assert!(is_weekend(FRIDAY_2100 - 7 * 86_400));
        assert!(!is_weekend(0));
    }

    #[test]
    fn deviation_is_signed_and_truncated() {
        let fair = 107_040_000_000_000;
        assert_eq!(deviation_bps(10_511_328, 10_000_000, fair), Ok(-180));
        assert_eq!(deviation_bps(10_704_000, 10_000_000, fair), Ok(0));
        // +0.99 bps truncates to 0 and -0.99 bps to 0
        assert_eq!(deviation_bps(10_705_060, 10_000_000, fair), Ok(0));
        assert_eq!(deviation_bps(10_702_940, 10_000_000, fair), Ok(0));
        assert_eq!(deviation_bps(10_757_520, 10_000_000, fair), Ok(50));
    }

    #[test]
    fn landing_exactly_on_fair_reads_zero() {
        let fair = PRICE_SCALE;
        assert_eq!(deviation_bps(5, 5, fair), Ok(0));
    }
}
