//! A shotgun clause between two founders.
//!
//! Both founders put their shares in this contract when they sign. Later either of them may name
//! a price per share, locking enough cash to buy the other out. The other founder then has until a
//! deadline to choose: sell at that price, or buy the first founder out at the same price. No answer
//! means sell. Whichever way it goes, shares and cash change hands in one transaction.
//!
//! There is no administrator, no upgrade path and no fee. The contract moves tokens; it knows
//! nothing about registered company shares.
//!
//! For Solidity readers: `require_auth` is the check you would write with `msg.sender`, except the
//! address is an argument and it must have signed. Token transfers need no separate `approve`: the
//! signature covers the call and the transfer inside it.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenClient, Address, Env,
};

const DAY_IN_LEDGERS: u32 = 17_280;
/// Every write keeps the agreement and the contract alive for at least this long.
pub const TTL_THRESHOLD: u32 = 130 * DAY_IN_LEDGERS;
pub const TTL_EXTEND_TO: u32 = 150 * DAY_IN_LEDGERS;

/// The answer window both founders sign up to, in seconds. A minute is only useful for a demo;
/// real agreements use weeks.
pub const MIN_ANSWER_WINDOW: u64 = 60;
pub const MAX_ANSWER_WINDOW: u64 = 90 * 24 * 60 * 60;

/// Numbered from 101 so they cannot be mistaken for the token contract's own errors.
#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// An agreement with this id already exists.
    IdTaken = 101,
    NotFound = 102,
    /// The founders must be two different accounts, neither of them this contract.
    BadFounders = 103,
    /// Shares and cash must be two different tokens.
    SameToken = 104,
    /// Each stake must be above zero, and the two together must fit in the token's number type.
    BadStake = 105,
    BadWindow = 106,
    /// The price must be above zero and small enough for both sides to be priced.
    BadPrice = 107,
    /// The action does not fit where the agreement is now.
    WrongStatus = 108,
    /// Only the two founders can do this.
    NotAFounder = 109,
    /// The answer deadline has passed: the only thing left is to settle it as a sale.
    DeadlinePassed = 110,
    DeadlineNotPassed = 111,
    /// Amounts must be above zero, and backing cannot exceed what buying costs.
    BadAmount = 112,
    /// Own money plus backing does not cover the price.
    NotEnough = 113,
    /// Nothing to collect.
    NothingOwed = 114,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    /// The first founder has deposited. The second has not signed.
    Proposed = 0,
    /// Both sets of shares are held. Either founder may name a price.
    Active = 1,
    /// A price is named and the cash is locked. The other founder has until the deadline.
    Offered = 2,
    /// The other founder chose to sell.
    Sold = 3,
    /// Nobody answered in time, which counts as selling.
    SoldBySilence = 4,
    /// The other founder chose to buy.
    Bought = 5,
    /// The first founder took their shares back before the second signed.
    Cancelled = 6,
    /// Both founders agreed to take their shares back.
    Unwound = 7,
}

/// Money or shares the contract could not deliver to a founder, held until it can.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Owed {
    pub shares: i128,
    pub cash: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Agreement {
    pub founder_a: Address,
    pub founder_b: Address,
    pub share_token: Address,
    pub cash_token: Address,
    /// Base units in one whole share. Prices are cash base units per whole share.
    pub share_unit: i128,
    pub shares_a: i128,
    pub shares_b: i128,
    pub answer_window: u64,
    pub status: Status,
    /// Who named the price. Absent until someone does.
    pub offeror: Option<Address>,
    pub price: i128,
    /// Ledger time, in seconds. Answers are accepted up to and including this second.
    pub deadline: u64,
    /// Cash put up by other accounts towards the answering founder buying.
    pub backed: i128,
    pub owed_a: Owed,
    pub owed_b: Owed,
    pub unwind_a: bool,
    pub unwind_b: bool,
    /// The ledger of each step, so that anyone can look up the transaction that made it.
    pub created_ledger: u32,
    pub signed_ledger: u32,
    pub offered_ledger: u32,
    pub closed_ledger: u32,
}

/// An agreement, and the ledger time it was read at.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Snapshot {
    pub agreement: Agreement,
    pub now: u64,
}

/// What a price means if a given founder names it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    /// The cash the founder naming the price locks: the other's shares at that price.
    pub lock: i128,
    /// What the other founder pays to buy instead: the first founder's shares at that price.
    pub buy: i128,
}

#[contracttype]
pub enum DataKey {
    Agreement(u64),
    /// Cash one account has put up to back the answering founder.
    Backing(u64, Address),
}

#[contractevent]
pub struct Proposed {
    #[topic]
    pub id: u64,
    pub founder_a: Address,
    pub founder_b: Address,
    pub shares_a: i128,
    pub shares_b: i128,
}

#[contractevent]
pub struct Signed {
    #[topic]
    pub id: u64,
}

#[contractevent]
pub struct Offered {
    #[topic]
    pub id: u64,
    pub offeror: Address,
    pub price: i128,
    pub locked: i128,
    pub deadline: u64,
}

#[contractevent]
pub struct Backed {
    #[topic]
    pub id: u64,
    pub from: Address,
    pub amount: i128,
}

/// The settlement: who ends up with every share, and what the other founder is paid.
#[contractevent]
pub struct Closed {
    #[topic]
    pub id: u64,
    pub status: Status,
    pub shares_to: Address,
    pub shares: i128,
    pub cash_to: Address,
    pub cash: i128,
}

#[contractevent]
pub struct Cancelled {
    #[topic]
    pub id: u64,
}

#[contractevent]
pub struct UnwindConsent {
    #[topic]
    pub id: u64,
    pub founder: Address,
    pub agrees: bool,
}

#[contractevent]
pub struct Unwound {
    #[topic]
    pub id: u64,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub id: u64,
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Claimed {
    #[topic]
    pub id: u64,
    pub founder: Address,
    pub shares: i128,
    pub cash: i128,
}

#[contract]
pub struct ShotgunClause;

#[contractimpl]
impl ShotgunClause {
    /// The first founder writes the terms and deposits their shares. `id` is any number not yet
    /// used; a random one cannot collide with someone else's.
    #[allow(clippy::too_many_arguments)]
    pub fn propose(
        env: Env,
        id: u64,
        founder_a: Address,
        founder_b: Address,
        share_token: Address,
        cash_token: Address,
        shares_a: i128,
        shares_b: i128,
        answer_window: u64,
    ) {
        founder_a.require_auth();
        let here = env.current_contract_address();
        if founder_a == founder_b || founder_a == here || founder_b == here {
            fail(&env, Error::BadFounders);
        }
        if share_token == cash_token {
            fail(&env, Error::SameToken);
        }
        if shares_a <= 0 || shares_b <= 0 || shares_a.checked_add(shares_b).is_none() {
            fail(&env, Error::BadStake);
        }
        if !(MIN_ANSWER_WINDOW..=MAX_ANSWER_WINDOW).contains(&answer_window) {
            fail(&env, Error::BadWindow);
        }
        if env.storage().persistent().has(&DataKey::Agreement(id)) {
            fail(&env, Error::IdTaken);
        }
        let decimals = TokenClient::new(&env, &share_token).decimals();
        let Some(share_unit) = 10i128.checked_pow(decimals) else {
            fail(&env, Error::BadStake);
        };
        let nothing = Owed { shares: 0, cash: 0 };
        let agreement = Agreement {
            founder_a: founder_a.clone(),
            founder_b: founder_b.clone(),
            share_token,
            cash_token,
            share_unit,
            shares_a,
            shares_b,
            answer_window,
            status: Status::Proposed,
            offeror: None,
            price: 0,
            deadline: 0,
            backed: 0,
            owed_a: nothing.clone(),
            owed_b: nothing,
            unwind_a: false,
            unwind_b: false,
            created_ledger: env.ledger().sequence(),
            signed_ledger: 0,
            offered_ledger: 0,
            closed_ledger: 0,
        };
        save(&env, id, &agreement);
        TokenClient::new(&env, &agreement.share_token).transfer(&founder_a, &here, &shares_a);
        Proposed {
            id,
            founder_a,
            founder_b,
            shares_a,
            shares_b,
        }
        .publish(&env);
    }

    /// The second founder accepts the terms by depositing their shares. From here on neither can
    /// leave alone.
    pub fn sign(env: Env, id: u64) {
        let mut agreement = load(&env, id);
        require_status(&env, &agreement, Status::Proposed);
        agreement.founder_b.require_auth();
        agreement.status = Status::Active;
        agreement.signed_ledger = env.ledger().sequence();
        save(&env, id, &agreement);
        TokenClient::new(&env, &agreement.share_token).transfer(
            &agreement.founder_b,
            env.current_contract_address(),
            &agreement.shares_b,
        );
        Signed { id }.publish(&env);
    }

    /// The first founder withdraws terms the second has not signed.
    pub fn cancel(env: Env, id: u64) {
        let mut agreement = load(&env, id);
        require_status(&env, &agreement, Status::Proposed);
        agreement.founder_a.require_auth();
        agreement.status = Status::Cancelled;
        agreement.closed_ledger = env.ledger().sequence();
        save(&env, id, &agreement);
        TokenClient::new(&env, &agreement.share_token).transfer(
            &env.current_contract_address(),
            &agreement.founder_a,
            &agreement.shares_a,
        );
        Cancelled { id }.publish(&env);
    }

    /// Names a price per whole share and locks the cash to buy the other founder out at it. There
    /// is one price per agreement, and it cannot be withdrawn.
    pub fn offer(env: Env, id: u64, offeror: Address, price: i128) {
        let mut agreement = load(&env, id);
        require_status(&env, &agreement, Status::Active);
        require_founder(&env, &agreement, &offeror);
        offeror.require_auth();
        let quote = quote_for(&env, &agreement, &offeror, price);
        let deadline = env.ledger().timestamp() + agreement.answer_window;
        agreement.status = Status::Offered;
        agreement.offeror = Some(offeror.clone());
        agreement.price = price;
        agreement.deadline = deadline;
        agreement.unwind_a = false;
        agreement.unwind_b = false;
        agreement.offered_ledger = env.ledger().sequence();
        save(&env, id, &agreement);
        TokenClient::new(&env, &agreement.cash_token).transfer(
            &offeror,
            env.current_contract_address(),
            &quote.lock,
        );
        Offered {
            id,
            offeror,
            price,
            locked: quote.lock,
            deadline,
        }
        .publish(&env);
    }

    /// Any account may put up cash so that the answering founder can choose to buy. The money is
    /// committed until the answer: it pays towards a purchase, and otherwise `withdraw` returns it.
    pub fn back(env: Env, id: u64, from: Address, amount: i128) {
        let mut agreement = load(&env, id);
        require_open(&env, &agreement);
        from.require_auth();
        let due = buy_cost(&env, &agreement);
        if amount <= 0 || amount > due - agreement.backed {
            fail(&env, Error::BadAmount);
        }
        agreement.backed += amount;
        save(&env, id, &agreement);
        let key = DataKey::Backing(id, from.clone());
        let stored: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        env.storage().persistent().set(&key, &(stored + amount));
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        TokenClient::new(&env, &agreement.cash_token).transfer(
            &from,
            env.current_contract_address(),
            &amount,
        );
        Backed { id, from, amount }.publish(&env);
    }

    /// The answering founder sells: all shares go to whoever named the price, and the locked cash
    /// goes to the seller.
    pub fn sell(env: Env, id: u64) {
        let agreement = load(&env, id);
        require_open(&env, &agreement);
        answerer(&env, &agreement).require_auth();
        close_as_sale(&env, id, agreement, Status::Sold);
    }

    /// After the deadline, silence counts as selling. Anyone may submit this, and somebody has to:
    /// nothing on the network runs by itself.
    pub fn settle(env: Env, id: u64) {
        let agreement = load(&env, id);
        require_status(&env, &agreement, Status::Offered);
        if env.ledger().timestamp() <= agreement.deadline {
            fail(&env, Error::DeadlineNotPassed);
        }
        close_as_sale(&env, id, agreement, Status::SoldBySilence);
    }

    /// The answering founder buys the other out at the named price. `pay` is what they put in
    /// themselves; backing covers the rest, and anything over the price comes straight back.
    ///
    /// The caller states `pay` so that backing arriving at the last moment cannot change the
    /// amount their signature covers.
    pub fn buy(env: Env, id: u64, pay: i128) {
        let mut agreement = load(&env, id);
        require_open(&env, &agreement);
        let buyer = answerer(&env, &agreement);
        buyer.require_auth();
        let due = buy_cost(&env, &agreement);
        if pay < 0 {
            fail(&env, Error::BadAmount);
        }
        let Some(put_in) = pay.checked_add(agreement.backed) else {
            fail(&env, Error::BadAmount);
        };
        if put_in < due {
            fail(&env, Error::NotEnough);
        }
        let Some(offeror) = agreement.offeror.clone() else {
            fail(&env, Error::WrongStatus);
        };
        let here = env.current_contract_address();
        if pay > 0 {
            TokenClient::new(&env, &agreement.cash_token).transfer(&buyer, &here, &pay);
        }
        let locked = lock_cost(&env, &agreement);
        let Some(to_offeror) = locked.checked_add(due) else {
            fail(&env, Error::BadPrice);
        };
        let shares = agreement.shares_a + agreement.shares_b;
        agreement.status = Status::Bought;
        agreement.closed_ledger = env.ledger().sequence();
        deliver(&env, &mut agreement, &buyer, shares, put_in - due);
        deliver(&env, &mut agreement, &offeror, 0, to_offeror);
        save(&env, id, &agreement);
        Closed {
            id,
            status: Status::Bought,
            shares_to: buyer,
            shares,
            cash_to: offeror,
            cash: due,
        }
        .publish(&env);
    }

    /// Returns a backer's money once the founder sold, by choice or by silence. Anyone may submit
    /// it; the money only ever goes back to the backer.
    pub fn withdraw(env: Env, id: u64, from: Address) {
        let agreement = load(&env, id);
        if !matches!(agreement.status, Status::Sold | Status::SoldBySilence) {
            fail(&env, Error::WrongStatus);
        }
        let key = DataKey::Backing(id, from.clone());
        let amount: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        if amount == 0 {
            fail(&env, Error::NothingOwed);
        }
        env.storage().persistent().remove(&key);
        TokenClient::new(&env, &agreement.cash_token).transfer(
            &env.current_contract_address(),
            &from,
            &amount,
        );
        Withdrawn { id, from, amount }.publish(&env);
    }

    /// Says whether a founder agrees to call the whole thing off. When both agree, each gets their
    /// own shares back. Only while no price has been named.
    pub fn consent_unwind(env: Env, id: u64, founder: Address, agrees: bool) {
        let mut agreement = load(&env, id);
        require_status(&env, &agreement, Status::Active);
        require_founder(&env, &agreement, &founder);
        founder.require_auth();
        if founder == agreement.founder_a {
            agreement.unwind_a = agrees;
        } else {
            agreement.unwind_b = agrees;
        }
        UnwindConsent {
            id,
            founder,
            agrees,
        }
        .publish(&env);
        if agreement.unwind_a && agreement.unwind_b {
            agreement.status = Status::Unwound;
            agreement.closed_ledger = env.ledger().sequence();
            let (a, b) = (agreement.founder_a.clone(), agreement.founder_b.clone());
            let (shares_a, shares_b) = (agreement.shares_a, agreement.shares_b);
            deliver(&env, &mut agreement, &a, shares_a, 0);
            deliver(&env, &mut agreement, &b, shares_b, 0);
            Unwound { id }.publish(&env);
        }
        save(&env, id, &agreement);
    }

    /// Collects what a settlement could not deliver, for example because the founder had removed
    /// their trustline. Anyone may submit it; it only ever pays the founder.
    pub fn claim(env: Env, id: u64, founder: Address) {
        let mut agreement = load(&env, id);
        require_founder(&env, &agreement, &founder);
        let owed = owed_to(&mut agreement, &founder).clone();
        if owed.shares == 0 && owed.cash == 0 {
            fail(&env, Error::NothingOwed);
        }
        *owed_to(&mut agreement, &founder) = Owed { shares: 0, cash: 0 };
        save(&env, id, &agreement);
        let here = env.current_contract_address();
        if owed.shares > 0 {
            TokenClient::new(&env, &agreement.share_token).transfer(&here, &founder, &owed.shares);
        }
        if owed.cash > 0 {
            TokenClient::new(&env, &agreement.cash_token).transfer(&here, &founder, &owed.cash);
        }
        Claimed {
            id,
            founder,
            shares: owed.shares,
            cash: owed.cash,
        }
        .publish(&env);
    }

    pub fn get(env: Env, id: u64) -> Snapshot {
        Snapshot {
            agreement: load(&env, id),
            now: env.ledger().timestamp(),
        }
    }

    /// What naming `price` would cost each side, so a founder can see it before signing.
    pub fn quote(env: Env, id: u64, offeror: Address, price: i128) -> Quote {
        let agreement = load(&env, id);
        require_founder(&env, &agreement, &offeror);
        quote_for(&env, &agreement, &offeror, price)
    }

    pub fn backing(env: Env, id: u64, from: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Backing(id, from))
            .unwrap_or(0)
    }
}

fn fail(env: &Env, error: Error) -> ! {
    panic_with_error!(env, error)
}

fn load(env: &Env, id: u64) -> Agreement {
    match env.storage().persistent().get(&DataKey::Agreement(id)) {
        Some(agreement) => agreement,
        None => fail(env, Error::NotFound),
    }
}

fn save(env: &Env, id: u64, agreement: &Agreement) {
    let key = DataKey::Agreement(id);
    env.storage().persistent().set(&key, agreement);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn require_status(env: &Env, agreement: &Agreement, status: Status) {
    if agreement.status != status {
        fail(env, Error::WrongStatus);
    }
}

/// A price is named and the deadline has not passed.
fn require_open(env: &Env, agreement: &Agreement) {
    require_status(env, agreement, Status::Offered);
    if env.ledger().timestamp() > agreement.deadline {
        fail(env, Error::DeadlinePassed);
    }
}

fn require_founder(env: &Env, agreement: &Agreement, who: &Address) {
    if *who != agreement.founder_a && *who != agreement.founder_b {
        fail(env, Error::NotAFounder);
    }
}

/// The founder who did not name the price.
fn answerer(env: &Env, agreement: &Agreement) -> Address {
    match &agreement.offeror {
        Some(offeror) if *offeror == agreement.founder_a => agreement.founder_b.clone(),
        Some(_) => agreement.founder_a.clone(),
        None => fail(env, Error::WrongStatus),
    }
}

/// Cash for `shares` at `price` per whole share, rounded up to the next base unit, so a seller is
/// never paid less than the named price. The difference is under one base unit (0.0000001 of a
/// Stellar asset).
fn cost(env: &Env, shares: i128, price: i128, unit: i128) -> i128 {
    let Some(total) = shares.checked_mul(price) else {
        fail(env, Error::BadPrice);
    };
    total / unit + i128::from(total % unit != 0)
}

fn quote_for(env: &Env, agreement: &Agreement, offeror: &Address, price: i128) -> Quote {
    if price <= 0 {
        fail(env, Error::BadPrice);
    }
    let (own, other) = if *offeror == agreement.founder_a {
        (agreement.shares_a, agreement.shares_b)
    } else {
        (agreement.shares_b, agreement.shares_a)
    };
    let quote = Quote {
        lock: cost(env, other, price, agreement.share_unit),
        buy: cost(env, own, price, agreement.share_unit),
    };
    // Buying pays the offeror both amounts at once, so their sum has to fit too.
    if quote.lock.checked_add(quote.buy).is_none() {
        fail(env, Error::BadPrice);
    }
    quote
}

/// The cash locked by the founder who named the price.
fn lock_cost(env: &Env, agreement: &Agreement) -> i128 {
    match &agreement.offeror {
        Some(offeror) => quote_for(env, agreement, offeror, agreement.price).lock,
        None => fail(env, Error::WrongStatus),
    }
}

fn buy_cost(env: &Env, agreement: &Agreement) -> i128 {
    match &agreement.offeror {
        Some(offeror) => quote_for(env, agreement, offeror, agreement.price).buy,
        None => fail(env, Error::WrongStatus),
    }
}

/// All shares to the founder who named the price, the locked cash to the other.
fn close_as_sale(env: &Env, id: u64, mut agreement: Agreement, status: Status) {
    let seller = answerer(env, &agreement);
    let Some(buyer) = agreement.offeror.clone() else {
        fail(env, Error::WrongStatus);
    };
    let cash = lock_cost(env, &agreement);
    let shares = agreement.shares_a + agreement.shares_b;
    agreement.status = status;
    agreement.closed_ledger = env.ledger().sequence();
    deliver(env, &mut agreement, &buyer, shares, 0);
    deliver(env, &mut agreement, &seller, 0, cash);
    save(env, id, &agreement);
    Closed {
        id,
        status,
        shares_to: buyer,
        shares,
        cash_to: seller,
        cash,
    }
    .publish(env);
}

fn owed_to<'a>(agreement: &'a mut Agreement, founder: &Address) -> &'a mut Owed {
    if *founder == agreement.founder_a {
        &mut agreement.owed_a
    } else {
        &mut agreement.owed_b
    }
}

/// Sends a founder their shares and cash. If the token refuses (no trustline, or the issuer froze
/// it), the amount is recorded as owed instead of failing the whole settlement. Otherwise a founder
/// could block the clause by making themselves unable to receive.
fn deliver(env: &Env, agreement: &mut Agreement, founder: &Address, shares: i128, cash: i128) {
    let here = env.current_contract_address();
    let send = |token: &Address, amount: i128| -> bool {
        if amount == 0 {
            return true;
        }
        let token = TokenClient::new(env, token);
        // A refused transfer is rolled back, but the network still counts the contract's own
        // balance entry as written, and simulation does not. Writing it first, with a transfer of
        // nothing to ourselves, puts it in the estimate, so an ordinary client can settle.
        token.transfer(&here, &here, &0);
        matches!(token.try_transfer(&here, founder, &amount), Ok(Ok(())))
    };
    if !send(&agreement.share_token, shares) {
        owed_to(agreement, founder).shares += shares;
    }
    let cash_token = agreement.cash_token.clone();
    if !send(&cash_token, cash) {
        owed_to(agreement, founder).cash += cash;
    }
}
