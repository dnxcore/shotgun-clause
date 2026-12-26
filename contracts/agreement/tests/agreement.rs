//! Every test runs twice: against the Rust code, and against the built Wasm that gets deployed.
//! Build it first: `stellar contract build`.

use shotgun_clause_agreement::{
    DataKey, Error, Owed, ShotgunClause, ShotgunClauseClient, Status, MAX_ANSWER_WINDOW,
    MIN_ANSWER_WINDOW, TTL_EXTEND_TO,
};
use soroban_sdk::{
    testutils::{
        storage::Persistent as _, Address as _, IssuerFlags, Ledger as _, StellarAssetContract,
    },
    token::{StellarAssetClient, TokenClient},
    Address, Env,
};

const WASM: &[u8] =
    include_bytes!("../../../target/wasm32v1-none/release/shotgun_clause_agreement.wasm");

/// One whole share, or one test dollar, in base units.
const ONE: i128 = 10_000_000;
const ID: u64 = 7;
const WINDOW: u64 = 600;
const START: u64 = 1_800_000_000;

#[derive(Clone, Copy)]
enum Build {
    Native,
    Wasm,
}

struct Fixture {
    env: Env,
    clause: ShotgunClauseClient<'static>,
    shares: StellarAssetContract,
    cash: StellarAssetContract,
    asha: Address,
    ben: Address,
}

impl Fixture {
    fn new(build: Build) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(START);
        let contract = match build {
            Build::Native => env.register(ShotgunClause, ()),
            Build::Wasm => env.register(WASM, ()),
        };
        let clause = ShotgunClauseClient::new(&env, &contract);
        let shares = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let cash = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let asha = Address::generate(&env);
        let ben = Address::generate(&env);
        Fixture {
            env,
            clause,
            shares,
            cash,
            asha,
            ben,
        }
    }

    fn mint_shares(&self, to: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, &self.shares.address()).mint(to, &amount);
    }

    fn mint_cash(&self, to: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, &self.cash.address()).mint(to, &amount);
    }

    fn shares_of(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.shares.address()).balance(who)
    }

    fn cash_of(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.cash.address()).balance(who)
    }

    fn propose(&self, shares_a: i128, shares_b: i128) {
        self.clause.propose(
            &ID,
            &self.asha,
            &self.ben,
            &self.shares.address(),
            &self.cash.address(),
            &shares_a,
            &shares_b,
            &WINDOW,
        );
    }

    /// Both founders hold exactly their stake and have deposited it.
    fn signed(&self, shares_a: i128, shares_b: i128) {
        self.mint_shares(&self.asha, shares_a);
        self.mint_shares(&self.ben, shares_b);
        self.propose(shares_a, shares_b);
        self.clause.sign(&ID);
    }

    /// Asha and Ben hold 500 shares each and Asha offers $1 a share.
    fn offered(&self) {
        self.signed(500 * ONE, 500 * ONE);
        self.mint_cash(&self.asha, 500 * ONE);
        self.clause.offer(&ID, &self.asha, &ONE);
    }

    fn agreement(&self) -> shotgun_clause_agreement::Agreement {
        self.clause.get(&ID).agreement
    }

    fn status(&self) -> Status {
        self.agreement().status
    }

    fn at(&self, seconds_after_start: u64) {
        self.env.ledger().set_timestamp(START + seconds_after_start);
    }

    /// The accounts whose signatures the last call required.
    fn signers(&self) -> std::vec::Vec<Address> {
        self.env.auths().into_iter().map(|(who, _)| who).collect()
    }

    /// Whatever happened, the contract must not be left holding anything.
    fn assert_empty(&self) {
        assert_eq!(self.shares_of(&self.clause.address), 0);
        assert_eq!(self.cash_of(&self.clause.address), 0);
    }
}

macro_rules! on_both_builds {
    ($(fn $name:ident($f:ident) $body:block)*) => {
        $(
            mod $name {
                use super::*;

                fn run($f: Fixture) $body

                #[test]
                fn native() {
                    run(Fixture::new(Build::Native));
                }

                #[test]
                fn wasm() {
                    run(Fixture::new(Build::Wasm));
                }
            }
        )*
    };
}

extern crate std;

on_both_builds! {
    fn signing_deposits_each_founders_shares(f) {
        f.mint_shares(&f.asha, 500 * ONE);
        f.mint_shares(&f.ben, 500 * ONE);

        f.propose(500 * ONE, 500 * ONE);
        assert_eq!(f.signers(), std::vec![f.asha.clone()]);
        assert_eq!(f.status(), Status::Proposed);
        assert_eq!(f.shares_of(&f.asha), 0);
        assert_eq!(f.shares_of(&f.ben), 500 * ONE);

        f.clause.sign(&ID);
        assert_eq!(f.signers(), std::vec![f.ben.clone()]);
        assert_eq!(f.status(), Status::Active);
        assert_eq!(f.shares_of(&f.ben), 0);
        assert_eq!(f.shares_of(&f.clause.address), 1_000 * ONE);
    }

    fn the_first_founder_can_cancel_only_before_the_second_signs(f) {
        f.mint_shares(&f.asha, 500 * ONE);
        f.mint_shares(&f.ben, 500 * ONE);
        f.propose(500 * ONE, 500 * ONE);
        f.clause.cancel(&ID);
        assert_eq!(f.signers(), std::vec![f.asha.clone()]);
        assert_eq!(f.status(), Status::Cancelled);
        assert_eq!(f.shares_of(&f.asha), 500 * ONE);
        assert_eq!(f.clause.try_sign(&ID), Err(Ok(Error::WrongStatus.into())));
        f.assert_empty();
    }

    fn a_signed_agreement_cannot_be_cancelled(f) {
        f.signed(500 * ONE, 500 * ONE);
        assert_eq!(f.clause.try_cancel(&ID), Err(Ok(Error::WrongStatus.into())));
    }

    fn an_id_is_used_once_even_after_cancelling(f) {
        f.mint_shares(&f.asha, 500 * ONE);
        f.propose(500 * ONE, 500 * ONE);
        f.clause.cancel(&ID);
        let again = f.clause.try_propose(
            &ID, &f.asha, &f.ben, &f.shares.address(), &f.cash.address(),
            &(500 * ONE), &(500 * ONE), &WINDOW,
        );
        assert_eq!(again, Err(Ok(Error::IdTaken.into())));
    }

    fn bad_terms_are_refused(f) {
        f.mint_shares(&f.asha, 500 * ONE);
        let shares = f.shares.address();
        let cash = f.cash.address();
        let propose = |a: &Address, b: &Address, c: &Address, sa: i128, sb: i128, window: u64| {
            f.clause.try_propose(&ID, a, b, &shares, c, &sa, &sb, &window).map(|_| ())
        };
        let refused = |error: Error| Err(Ok(error.into()));
        let here = f.clause.address.clone();
        assert_eq!(propose(&f.asha, &f.asha, &cash, ONE, ONE, WINDOW), refused(Error::BadFounders));
        assert_eq!(propose(&f.asha, &here, &cash, ONE, ONE, WINDOW), refused(Error::BadFounders));
        assert_eq!(propose(&f.asha, &f.ben, &shares, ONE, ONE, WINDOW), refused(Error::SameToken));
        assert_eq!(propose(&f.asha, &f.ben, &cash, 0, ONE, WINDOW), refused(Error::BadStake));
        assert_eq!(propose(&f.asha, &f.ben, &cash, ONE, -1, WINDOW), refused(Error::BadStake));
        assert_eq!(propose(&f.asha, &f.ben, &cash, i128::MAX, ONE, WINDOW), refused(Error::BadStake));
        for window in [0, MIN_ANSWER_WINDOW - 1, MAX_ANSWER_WINDOW + 1] {
            assert_eq!(propose(&f.asha, &f.ben, &cash, ONE, ONE, window), refused(Error::BadWindow));
        }
        assert_eq!(f.clause.try_get(&ID).map(|_| ()), Err(Ok(Error::NotFound.into())));
        assert_eq!(f.shares_of(&f.asha), 500 * ONE);
    }

    fn the_shortest_and_longest_windows_are_accepted(f) {
        f.mint_shares(&f.asha, 2 * ONE);
        for (id, window) in [(1, MIN_ANSWER_WINDOW), (2, MAX_ANSWER_WINDOW)] {
            f.clause.propose(
                &id, &f.asha, &f.ben, &f.shares.address(), &f.cash.address(), &ONE, &ONE, &window,
            );
            assert_eq!(f.clause.get(&id).agreement.answer_window, window);
        }
    }

    fn a_price_cannot_be_named_before_both_sign(f) {
        f.mint_shares(&f.asha, 500 * ONE);
        f.mint_cash(&f.asha, 500 * ONE);
        f.propose(500 * ONE, 500 * ONE);
        assert_eq!(
            f.clause.try_offer(&ID, &f.asha, &ONE),
            Err(Ok(Error::WrongStatus.into()))
        );
    }

    fn naming_a_price_locks_the_cash_to_buy_the_other_out(f) {
        f.signed(600 * ONE, 400 * ONE);
        f.mint_cash(&f.asha, 1_000 * ONE);
        let quote = f.clause.quote(&ID, &f.asha, &(2 * ONE));
        assert_eq!((quote.lock, quote.buy), (800 * ONE, 1_200 * ONE));

        f.clause.offer(&ID, &f.asha, &(2 * ONE));
        assert_eq!(f.signers(), std::vec![f.asha.clone()]);
        let agreement = f.agreement();
        assert_eq!(agreement.status, Status::Offered);
        assert_eq!(agreement.offeror, Some(f.asha.clone()));
        assert_eq!(agreement.deadline, START + WINDOW);
        assert_eq!(f.cash_of(&f.asha), 200 * ONE);
        assert_eq!(f.cash_of(&f.clause.address), 800 * ONE);
    }

    fn there_is_one_price_per_agreement(f) {
        f.offered();
        f.mint_cash(&f.ben, 5_000 * ONE);
        for who in [&f.asha, &f.ben] {
            assert_eq!(
                f.clause.try_offer(&ID, who, &(3 * ONE)),
                Err(Ok(Error::WrongStatus.into()))
            );
        }
    }

    fn only_founders_can_name_a_price_and_it_must_be_payable(f) {
        f.signed(500 * ONE, 500 * ONE);
        let stranger = Address::generate(&f.env);
        f.mint_cash(&stranger, 500 * ONE);
        assert_eq!(
            f.clause.try_offer(&ID, &stranger, &ONE),
            Err(Ok(Error::NotAFounder.into()))
        );
        for price in [0, -ONE, i128::MAX] {
            assert_eq!(
                f.clause.try_offer(&ID, &f.asha, &price),
                Err(Ok(Error::BadPrice.into()))
            );
        }
        // No cash, so the token refuses the lock and nothing changes.
        assert!(f.clause.try_offer(&ID, &f.asha, &ONE).is_err());
        assert_eq!(f.status(), Status::Active);
    }

    fn selling_moves_every_share_and_the_cash_at_once(f) {
        f.offered();
        f.clause.sell(&ID);
        assert_eq!(f.signers(), std::vec![f.ben.clone()]);
        assert_eq!(f.status(), Status::Sold);
        assert_eq!(f.shares_of(&f.asha), 1_000 * ONE);
        assert_eq!(f.shares_of(&f.ben), 0);
        assert_eq!(f.cash_of(&f.ben), 500 * ONE);
        assert_eq!(f.cash_of(&f.asha), 0);
        f.assert_empty();
    }

    fn buying_moves_every_share_and_pays_the_offeror_at_once(f) {
        f.offered();
        f.mint_cash(&f.ben, 700 * ONE);
        f.clause.buy(&ID, &(500 * ONE));
        assert_eq!(f.signers(), std::vec![f.ben.clone()]);
        assert_eq!(f.status(), Status::Bought);
        assert_eq!(f.shares_of(&f.ben), 1_000 * ONE);
        assert_eq!(f.shares_of(&f.asha), 0);
        // Asha gets the locked 500 back and Ben's 500 for her shares.
        assert_eq!(f.cash_of(&f.asha), 1_000 * ONE);
        assert_eq!(f.cash_of(&f.ben), 200 * ONE);
        f.assert_empty();
    }

    fn the_second_founder_can_name_the_price(f) {
        f.signed(600 * ONE, 400 * ONE);
        f.mint_cash(&f.ben, 600 * ONE);
        f.clause.offer(&ID, &f.ben, &ONE);
        f.clause.sell(&ID);
        assert_eq!(f.signers(), std::vec![f.asha.clone()]);
        assert_eq!(f.shares_of(&f.ben), 1_000 * ONE);
        assert_eq!(f.cash_of(&f.asha), 600 * ONE);
        f.assert_empty();
    }

    fn a_smaller_stake_that_buys_pays_for_the_larger_one(f) {
        f.signed(600 * ONE, 400 * ONE);
        f.mint_cash(&f.asha, 800 * ONE);
        f.mint_cash(&f.ben, 1_200 * ONE);
        f.clause.offer(&ID, &f.asha, &(2 * ONE));
        f.clause.buy(&ID, &(1_200 * ONE));
        assert_eq!(f.shares_of(&f.ben), 1_000 * ONE);
        assert_eq!(f.cash_of(&f.asha), 2_000 * ONE);
        assert_eq!(f.cash_of(&f.ben), 0);
        f.assert_empty();
    }

    fn buying_needs_the_whole_price(f) {
        f.offered();
        f.mint_cash(&f.ben, 500 * ONE);
        assert_eq!(
            f.clause.try_buy(&ID, &(500 * ONE - 1)),
            Err(Ok(Error::NotEnough.into()))
        );
        assert_eq!(f.clause.try_buy(&ID, &-1), Err(Ok(Error::BadAmount.into())));
        assert_eq!(f.status(), Status::Offered);
    }

    fn fractions_round_up_so_the_seller_is_never_short(f) {
        // A third of a share at a third of a dollar.
        let stake_a = 1_000 * ONE;
        let stake_b = 3_333_333;
        f.signed(stake_a, stake_b);
        let price = 3_333_333;
        f.mint_cash(&f.asha, ONE);
        let quote = f.clause.quote(&ID, &f.asha, &price);
        // 3_333_333 * 3_333_333 / 10^7 = 1_111_110.888..., so 1_111_111.
        assert_eq!(quote.lock, 1_111_111);
        assert!(quote.lock * ONE >= stake_b * price);
        assert!((quote.lock - 1) * ONE < stake_b * price);
        // An exact product is not rounded.
        assert_eq!(quote.buy, 333_333_300 * 10);
        f.clause.offer(&ID, &f.asha, &price);
        f.clause.sell(&ID);
        assert_eq!(f.cash_of(&f.ben), 1_111_111);
        f.assert_empty();
    }

    fn the_smallest_price_still_costs_something(f) {
        f.signed(1, 1);
        f.mint_cash(&f.asha, 1);
        f.clause.offer(&ID, &f.asha, &1);
        f.clause.sell(&ID);
        assert_eq!(f.cash_of(&f.ben), 1);
        f.assert_empty();
    }

    fn answers_are_accepted_up_to_and_including_the_deadline(f) {
        f.offered();
        f.at(WINDOW);
        assert_eq!(
            f.clause.try_settle(&ID),
            Err(Ok(Error::DeadlineNotPassed.into()))
        );
        f.clause.sell(&ID);
        assert_eq!(f.status(), Status::Sold);
    }

    fn buying_at_the_last_second_works(f) {
        f.offered();
        f.mint_cash(&f.ben, 500 * ONE);
        f.at(WINDOW);
        f.clause.buy(&ID, &(500 * ONE));
        assert_eq!(f.status(), Status::Bought);
    }

    fn after_the_deadline_only_settling_is_left(f) {
        f.offered();
        f.mint_cash(&f.ben, 500 * ONE);
        f.at(WINDOW + 1);
        let late = Err(Ok(Error::DeadlinePassed.into()));
        assert_eq!(f.clause.try_sell(&ID), late);
        assert_eq!(f.clause.try_buy(&ID, &(500 * ONE)), late);
        assert_eq!(f.clause.try_back(&ID, &f.ben, &ONE), late);

        f.env.set_auths(&[]);
        f.clause.settle(&ID);
        assert!(f.signers().is_empty(), "anyone may submit it");
        assert_eq!(f.status(), Status::SoldBySilence);
        assert_eq!(f.shares_of(&f.asha), 1_000 * ONE);
        assert_eq!(f.cash_of(&f.ben), 1_000 * ONE);
        f.assert_empty();
    }

    fn nothing_settles_twice(f) {
        f.offered();
        f.clause.sell(&ID);
        f.at(WINDOW + 1);
        let done = Err(Ok(Error::WrongStatus.into()));
        assert_eq!(f.clause.try_sell(&ID), done);
        assert_eq!(f.clause.try_buy(&ID, &0), done);
        assert_eq!(f.clause.try_settle(&ID), done);
    }

    fn another_account_can_back_the_founder_who_has_no_cash(f) {
        f.offered();
        let chen = Address::generate(&f.env);
        f.mint_cash(&chen, 500 * ONE);
        f.clause.back(&ID, &chen, &(500 * ONE));
        assert_eq!(f.signers(), std::vec![chen.clone()]);
        assert_eq!(f.agreement().backed, 500 * ONE);
        assert_eq!(f.clause.backing(&ID, &chen), 500 * ONE);

        f.clause.buy(&ID, &0);
        assert_eq!(f.signers(), std::vec![f.ben.clone()]);
        assert_eq!(f.shares_of(&f.ben), 1_000 * ONE);
        assert_eq!(f.cash_of(&f.asha), 1_000 * ONE);
        assert_eq!(
            f.clause.try_withdraw(&ID, &chen),
            Err(Ok(Error::WrongStatus.into()))
        );
        f.assert_empty();
    }

    fn backing_can_cover_part_of_the_price(f) {
        f.offered();
        let chen = Address::generate(&f.env);
        f.mint_cash(&chen, 300 * ONE);
        f.mint_cash(&f.ben, 200 * ONE);
        f.clause.back(&ID, &chen, &(100 * ONE));
        f.clause.back(&ID, &chen, &(200 * ONE));
        assert_eq!(f.clause.backing(&ID, &chen), 300 * ONE);
        f.clause.buy(&ID, &(200 * ONE));
        assert_eq!(f.cash_of(&f.ben), 0);
        assert_eq!(f.cash_of(&f.asha), 1_000 * ONE);
        f.assert_empty();
    }

    fn backing_that_arrives_late_comes_back_to_the_buyer_as_change(f) {
        f.offered();
        let chen = Address::generate(&f.env);
        f.mint_cash(&chen, 100 * ONE);
        f.mint_cash(&f.ben, 500 * ONE);
        // Ben signs for the full 500; Chen's 100 lands first.
        f.clause.back(&ID, &chen, &(100 * ONE));
        f.clause.buy(&ID, &(500 * ONE));
        assert_eq!(f.cash_of(&f.ben), 100 * ONE);
        assert_eq!(f.cash_of(&f.asha), 1_000 * ONE);
        f.assert_empty();
    }

    fn backing_is_capped_at_the_price_and_only_while_a_price_is_open(f) {
        f.signed(500 * ONE, 500 * ONE);
        let chen = Address::generate(&f.env);
        f.mint_cash(&chen, 2_000 * ONE);
        assert_eq!(
            f.clause.try_back(&ID, &chen, &ONE),
            Err(Ok(Error::WrongStatus.into()))
        );
        f.mint_cash(&f.asha, 500 * ONE);
        f.clause.offer(&ID, &f.asha, &ONE);
        for amount in [0, -1, 500 * ONE + 1] {
            assert_eq!(
                f.clause.try_back(&ID, &chen, &amount),
                Err(Ok(Error::BadAmount.into()))
            );
        }
        f.clause.back(&ID, &chen, &(500 * ONE));
        assert_eq!(
            f.clause.try_back(&ID, &chen, &1),
            Err(Ok(Error::BadAmount.into()))
        );
    }

    fn backers_get_their_money_back_when_the_founder_sells(f) {
        f.offered();
        let chen = Address::generate(&f.env);
        let dee = Address::generate(&f.env);
        f.mint_cash(&chen, 100 * ONE);
        f.mint_cash(&dee, 50 * ONE);
        f.clause.back(&ID, &chen, &(100 * ONE));
        f.clause.back(&ID, &dee, &(50 * ONE));
        assert_eq!(
            f.clause.try_withdraw(&ID, &chen),
            Err(Ok(Error::WrongStatus.into()))
        );
        f.clause.sell(&ID);
        assert_eq!(f.cash_of(&f.ben), 500 * ONE);

        f.env.set_auths(&[]);
        f.clause.withdraw(&ID, &chen);
        f.clause.withdraw(&ID, &dee);
        assert_eq!(f.cash_of(&chen), 100 * ONE);
        assert_eq!(f.cash_of(&dee), 50 * ONE);
        assert_eq!(
            f.clause.try_withdraw(&ID, &chen),
            Err(Ok(Error::NothingOwed.into()))
        );
        f.assert_empty();
    }

    fn backers_get_their_money_back_after_silence(f) {
        f.offered();
        let chen = Address::generate(&f.env);
        f.mint_cash(&chen, 500 * ONE);
        f.clause.back(&ID, &chen, &(500 * ONE));
        f.at(WINDOW + 1);
        f.clause.settle(&ID);
        f.clause.withdraw(&ID, &chen);
        assert_eq!(f.cash_of(&chen), 500 * ONE);
        f.assert_empty();
    }

    fn both_founders_can_unwind_before_a_price_is_named(f) {
        f.signed(600 * ONE, 400 * ONE);
        f.clause.consent_unwind(&ID, &f.asha, &true);
        assert_eq!(f.signers(), std::vec![f.asha.clone()]);
        assert_eq!(f.status(), Status::Active);
        f.clause.consent_unwind(&ID, &f.ben, &true);
        assert_eq!(f.status(), Status::Unwound);
        assert_eq!(f.shares_of(&f.asha), 600 * ONE);
        assert_eq!(f.shares_of(&f.ben), 400 * ONE);
        f.assert_empty();
    }

    fn consent_to_unwind_can_be_taken_back(f) {
        f.signed(500 * ONE, 500 * ONE);
        f.clause.consent_unwind(&ID, &f.asha, &true);
        f.clause.consent_unwind(&ID, &f.asha, &false);
        f.clause.consent_unwind(&ID, &f.ben, &true);
        assert_eq!(f.status(), Status::Active);
    }

    fn naming_a_price_clears_consent_and_ends_unwinding(f) {
        f.signed(500 * ONE, 500 * ONE);
        f.clause.consent_unwind(&ID, &f.ben, &true);
        f.mint_cash(&f.asha, 500 * ONE);
        f.clause.offer(&ID, &f.asha, &ONE);
        assert!(!f.agreement().unwind_b);
        assert_eq!(
            f.clause.try_consent_unwind(&ID, &f.asha, &true),
            Err(Ok(Error::WrongStatus.into()))
        );
    }

    fn a_stranger_cannot_unwind_or_claim(f) {
        f.signed(500 * ONE, 500 * ONE);
        let stranger = Address::generate(&f.env);
        assert_eq!(
            f.clause.try_consent_unwind(&ID, &stranger, &true),
            Err(Ok(Error::NotAFounder.into()))
        );
        assert_eq!(
            f.clause.try_claim(&ID, &stranger),
            Err(Ok(Error::NotAFounder.into()))
        );
        assert_eq!(
            f.clause.try_claim(&ID, &f.asha),
            Err(Ok(Error::NothingOwed.into()))
        );
    }

    fn every_step_that_moves_someones_tokens_needs_their_signature(f) {
        f.mint_shares(&f.asha, 500 * ONE);
        f.mint_shares(&f.ben, 500 * ONE);
        f.mint_cash(&f.asha, 500 * ONE);
        f.mint_cash(&f.ben, 500 * ONE);
        f.env.set_auths(&[]);
        let shares = f.shares.address();
        let cash = f.cash.address();
        assert!(f.clause
            .try_propose(&ID, &f.asha, &f.ben, &shares, &cash, &ONE, &ONE, &WINDOW)
            .is_err());

        f.env.mock_all_auths();
        f.propose(500 * ONE, 500 * ONE);
        f.env.set_auths(&[]);
        assert!(f.clause.try_sign(&ID).is_err());
        assert!(f.clause.try_cancel(&ID).is_err());

        f.env.mock_all_auths();
        f.clause.sign(&ID);
        f.env.set_auths(&[]);
        assert!(f.clause.try_offer(&ID, &f.asha, &ONE).is_err());
        assert!(f.clause.try_consent_unwind(&ID, &f.asha, &true).is_err());

        f.env.mock_all_auths();
        f.clause.offer(&ID, &f.asha, &ONE);
        f.env.set_auths(&[]);
        assert!(f.clause.try_sell(&ID).is_err());
        assert!(f.clause.try_buy(&ID, &(500 * ONE)).is_err());
        assert!(f.clause.try_back(&ID, &f.ben, &ONE).is_err());
        assert_eq!(f.status(), Status::Offered);
        assert_eq!(f.cash_of(&f.ben), 500 * ONE);
    }

    fn a_seller_who_cannot_receive_does_not_block_the_clause(f) {
        f.cash.issuer().set_flag(IssuerFlags::RevocableFlag);
        f.offered();
        let cash = StellarAssetClient::new(&f.env, &f.cash.address());
        cash.set_authorized(&f.ben, &false);

        f.at(WINDOW + 1);
        f.clause.settle(&ID);
        assert_eq!(f.status(), Status::SoldBySilence);
        assert_eq!(f.shares_of(&f.asha), 1_000 * ONE);
        assert_eq!(f.cash_of(&f.ben), 0);
        assert_eq!(f.agreement().owed_b, Owed { shares: 0, cash: 500 * ONE });
        assert!(f.clause.try_claim(&ID, &f.ben).is_err());

        cash.set_authorized(&f.ben, &true);
        f.env.set_auths(&[]);
        f.clause.claim(&ID, &f.ben);
        assert_eq!(f.cash_of(&f.ben), 500 * ONE);
        assert_eq!(f.agreement().owed_b, Owed { shares: 0, cash: 0 });
        f.assert_empty();
    }

    fn an_offeror_who_cannot_receive_shares_still_gets_bought_from(f) {
        f.shares.issuer().set_flag(IssuerFlags::RevocableFlag);
        f.offered();
        let shares = StellarAssetClient::new(&f.env, &f.shares.address());
        shares.set_authorized(&f.asha, &false);
        f.at(WINDOW + 1);
        f.clause.settle(&ID);
        assert_eq!(f.cash_of(&f.ben), 500 * ONE);
        assert_eq!(f.agreement().owed_a, Owed { shares: 1_000 * ONE, cash: 0 });
        shares.set_authorized(&f.asha, &true);
        f.clause.claim(&ID, &f.asha);
        assert_eq!(f.shares_of(&f.asha), 1_000 * ONE);
        f.assert_empty();
    }

    fn every_write_keeps_the_agreement_for_at_least_120_days(f) {
        let ttl = |key: DataKey| {
            f.env.as_contract(&f.clause.address, || {
                f.env.storage().persistent().get_ttl(&key)
            })
        };
        let enough = 120 * 17_280;
        assert!(TTL_EXTEND_TO >= enough);
        f.offered();
        assert!(ttl(DataKey::Agreement(ID)) >= enough);
        let chen = Address::generate(&f.env);
        f.mint_cash(&chen, ONE);
        f.clause.back(&ID, &chen, &ONE);
        assert!(ttl(DataKey::Backing(ID, chen.clone())) >= enough);
        f.env.ledger().set_sequence_number(f.env.ledger().sequence() + 40 * 17_280);
        f.clause.sell(&ID);
        assert!(ttl(DataKey::Agreement(ID)) >= enough);
    }

    fn agreements_do_not_touch_each_others_deposits(f) {
        f.offered();
        let carl = Address::generate(&f.env);
        let dana = Address::generate(&f.env);
        f.mint_shares(&carl, 10 * ONE);
        f.mint_shares(&dana, 30 * ONE);
        f.mint_cash(&dana, 100 * ONE);
        f.clause.propose(
            &8, &carl, &dana, &f.shares.address(), &f.cash.address(),
            &(10 * ONE), &(30 * ONE), &WINDOW,
        );
        f.clause.sign(&8);
        f.clause.offer(&8, &dana, &(5 * ONE));
        f.clause.sell(&ID);
        assert_eq!(f.shares_of(&f.clause.address), 40 * ONE);
        assert_eq!(f.cash_of(&f.clause.address), 50 * ONE);
        f.clause.sell(&8);
        assert_eq!(f.cash_of(&carl), 50 * ONE);
        assert_eq!(f.shares_of(&dana), 40 * ONE);
        f.assert_empty();
    }

    fn nothing_is_created_or_lost_across_many_stakes_and_prices(f) {
        // A fixed pseudo-random walk, so a failure reproduces.
        let mut seed: u64 = 0x2026_1226;
        let mut next = |limit: u64| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
            (seed >> 17) % limit + 1
        };
        for id in 0..24u64 {
            let (a, b) = (Address::generate(&f.env), Address::generate(&f.env));
            let stake_a = i128::from(next(5_000_000_000));
            let stake_b = i128::from(next(5_000_000_000));
            let price = i128::from(next(90_000_000));
            f.mint_shares(&a, stake_a);
            f.mint_shares(&b, stake_b);
            f.clause.propose(
                &(100 + id), &a, &b, &f.shares.address(), &f.cash.address(),
                &stake_a, &stake_b, &WINDOW,
            );
            f.clause.sign(&(100 + id));
            let quote = f.clause.quote(&(100 + id), &a, &price);
            f.mint_cash(&a, quote.lock);
            f.clause.offer(&(100 + id), &a, &price);
            if id % 2 == 0 {
                f.clause.sell(&(100 + id));
                assert_eq!((f.shares_of(&a), f.cash_of(&b)), (stake_a + stake_b, quote.lock));
                assert_eq!((f.shares_of(&b), f.cash_of(&a)), (0, 0));
            } else {
                f.mint_cash(&b, quote.buy);
                f.clause.buy(&(100 + id), &quote.buy);
                assert_eq!((f.shares_of(&b), f.cash_of(&a)), (stake_a + stake_b, quote.lock + quote.buy));
                assert_eq!((f.shares_of(&a), f.cash_of(&b)), (0, 0));
            }
            f.assert_empty();
        }
    }
}
