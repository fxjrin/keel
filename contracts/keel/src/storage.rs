use soroban_sdk::{contracttype, Env};

use crate::{Error, Mandate, MandateState};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 29 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 30 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone)]
enum DataKey {
    NextId,
    Mandate(u32),
    State(u32),
}

/// Stores a new mandate with a fresh state and returns its id, starting at 1.
pub(crate) fn create(env: &Env, mandate: &Mandate) -> Result<u32, Error> {
    let instance = env.storage().instance();
    let id = instance
        .get::<_, u32>(&DataKey::NextId)
        .unwrap_or(0)
        .checked_add(1)
        .ok_or(Error::Overflow)?;
    instance.set(&DataKey::NextId, &id);
    instance.extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
    write_mandate(env, id, mandate);
    write_state(
        env,
        id,
        &MandateState {
            paused: false,
            day: 0,
            spent_quote: 0,
        },
    );
    Ok(id)
}

pub(crate) fn mandate(env: &Env, id: u32) -> Result<Mandate, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Mandate(id))
        .ok_or(Error::NotFound)
}

pub(crate) fn state(env: &Env, id: u32) -> Result<MandateState, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::State(id))
        .ok_or(Error::NotFound)
}

pub(crate) fn write_mandate(env: &Env, id: u32, mandate: &Mandate) {
    let key = DataKey::Mandate(id);
    env.storage().persistent().set(&key, mandate);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

/// Writes the state and keeps the contract and both entries of a mandate in use alive.
pub(crate) fn write_state(env: &Env, id: u32, state: &MandateState) {
    let persistent = env.storage().persistent();
    let key = DataKey::State(id);
    persistent.set(&key, state);
    persistent.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    persistent.extend_ttl(&DataKey::Mandate(id), TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}
