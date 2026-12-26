import { describe, expect, it } from 'vitest';
import { toAgreement } from './chain/clause.ts';
import { explain, isBusy, messageOf, patiently } from './chain/errors.ts';
import {
  Status,
  TOO_LATE_MARGIN,
  UNIT,
  answererOf,
  clockState,
  cost,
  countdown,
  duration,
  escrowedShares,
  formatAmount,
  isDemoWindow,
  lockedCash,
  money,
  outcomeFor,
  parseAmount,
  quote,
  type Agreement,
} from './model.ts';

const agreement: Agreement = {
  founderA: 'asha',
  founderB: 'ben',
  shareToken: 'shares',
  cashToken: 'cash',
  shareUnit: UNIT,
  sharesA: 600n * UNIT,
  sharesB: 400n * UNIT,
  answerWindow: 600,
  status: Status.Offered,
  offeror: 'asha',
  price: 2n * UNIT,
  deadline: 1_000,
  backed: 0n,
  owedA: { shares: 0n, cash: 0n },
  owedB: { shares: 0n, cash: 0n },
  unwindA: false,
  unwindB: false,
  createdLedger: 1,
  signedLedger: 2,
  offeredLedger: 3,
  closedLedger: 0,
};

const shares = (raw: bigint) => formatAmount(raw);

describe('amounts', () => {
  it('reads what a person types', () => {
    expect(parseAmount('1')).toBe(UNIT);
    expect(parseAmount(' 1,234.5 ')).toBe(12_345_000_000n);
    expect(parseAmount('0.0000001')).toBe(1n);
  });

  it('refuses what is not a positive amount', () => {
    for (const text of ['', '0', '-1', '1.00000001', 'ten', '1e3', '.5']) {
      expect(parseAmount(text), text).toBeNull();
    }
  });

  it('writes amounts back', () => {
    expect(formatAmount(1_000n * UNIT)).toBe('1,000');
    expect(money(5n * UNIT)).toBe('$5');
    expect(money(UNIT / 2n)).toBe('$0.50');
    expect(money(1_111_111n)).toBe('$0.1111111');
  });
});

describe('the price', () => {
  // The same figures as the contract's own test, so the preview cannot drift from the chain.
  it('rounds up, in the seller’s favour', () => {
    expect(cost(3_333_333n, 3_333_333n, UNIT)).toBe(1_111_111n);
    expect(cost(1n, 1n, UNIT)).toBe(1n);
    expect(cost(500n * UNIT, UNIT, UNIT)).toBe(500n * UNIT);
  });

  it('locks the other founder’s stake and prices the namer’s own for buying', () => {
    expect(quote(agreement, 'asha', 2n * UNIT)).toEqual({
      lock: 800n * UNIT,
      buy: 1_200n * UNIT,
    });
    expect(quote(agreement, 'ben', 2n * UNIT)).toEqual({
      lock: 1_200n * UNIT,
      buy: 800n * UNIT,
    });
  });
});

describe('who holds what', () => {
  it('counts the shares the contract holds', () => {
    expect(escrowedShares(agreement, 'asha')).toBe(600n * UNIT);
    expect(escrowedShares({ ...agreement, status: Status.Proposed }, 'ben')).toBe(0n);
    expect(escrowedShares({ ...agreement, status: Status.Sold }, 'asha')).toBe(0n);
  });

  it('shows locked cash only for whoever named the price, while it is open', () => {
    expect(lockedCash(agreement, 'asha')).toBe(800n * UNIT);
    expect(lockedCash(agreement, 'ben')).toBe(0n);
    expect(lockedCash({ ...agreement, status: Status.Bought }, 'asha')).toBe(0n);
  });

  it('knows who has to answer', () => {
    expect(answererOf(agreement)).toBe('ben');
    expect(answererOf({ ...agreement, offeror: 'ben' })).toBe('asha');
    expect(answererOf({ ...agreement, offeror: null })).toBeNull();
  });
});

describe('the outcome, in words', () => {
  const of = (status: Agreement['status'], founder: string) =>
    outcomeFor({ ...agreement, status }, founder, shares, money);

  it('says nothing while the price is open', () => {
    expect(of(Status.Offered, 'asha')).toBeNull();
  });

  it('describes a sale, by answer or by silence', () => {
    for (const status of [Status.Sold, Status.SoldBySilence]) {
      expect(of(status, 'asha')).toBe('Bought 400 shares for $800');
      expect(of(status, 'ben')).toBe('Sold 400 shares for $800');
    }
  });

  it('describes a purchase', () => {
    expect(of(Status.Bought, 'ben')).toBe('Bought 600 shares for $1,200');
    expect(of(Status.Bought, 'asha')).toBe(
      'Sold 600 shares for $1,200, and got the locked $800 back',
    );
  });

  it('describes an unwind', () => {
    expect(of(Status.Unwound, 'ben')).toBe('Took 400 shares back');
  });
});

describe('the deadline', () => {
  it('stops offering the buttons just before it, and settles only after it', () => {
    expect(clockState(1_000, 1_000 - TOO_LATE_MARGIN - 1)).toBe('open');
    expect(clockState(1_000, 1_000 - TOO_LATE_MARGIN)).toBe('closing');
    expect(clockState(1_000, 1_000)).toBe('closing');
    expect(clockState(1_000, 1_001)).toBe('passed');
  });

  it('writes the time left', () => {
    expect(countdown(299)).toBe('4:59');
    expect(countdown(-5)).toBe('0:00');
    expect(countdown(3_661)).toBe('1:01:01');
    expect(countdown(30 * 86_400)).toBe('30 days');
    expect(duration(60)).toBe('60 seconds');
    expect(duration(300)).toBe('5 minutes');
  });

  it('calls anything under a day a demo deadline', () => {
    expect(isDemoWindow(300)).toBe(true);
    expect(isDemoWindow(7 * 86_400)).toBe(false);
  });
});

describe('reading the contract', () => {
  it('turns the contract’s record into the page’s', () => {
    const read = toAgreement({
      founder_a: 'asha',
      founder_b: 'ben',
      share_token: 'shares',
      cash_token: 'cash',
      share_unit: UNIT,
      shares_a: 1n,
      shares_b: 2n,
      answer_window: 600n,
      status: 1,
      offeror: null,
      price: 0n,
      deadline: 0n,
      backed: 0n,
      owed_a: { shares: 0n, cash: 0n },
      owed_b: { shares: 0n, cash: 0n },
      unwind_a: true,
      unwind_b: false,
      created_ledger: 5,
      signed_ledger: 6,
      offered_ledger: 0,
      closed_ledger: 0,
    });
    expect(read).toMatchObject({ status: Status.Active, offeror: null, answerWindow: 600 });
  });

  it('asks again while the server is only busy, and reads its bare error objects', async () => {
    const busy = { code: -32004, message: 'preflight queue full; retry later' };
    expect(messageOf(busy)).toBe('preflight queue full; retry later');
    expect(isBusy(busy)).toBe(true);
    expect(isBusy(new Error('HostError: Error(Contract, #111) ... timeout'))).toBe(false);

    let asked = 0;
    const answer = await patiently(
      () => (++asked < 3 ? Promise.reject(busy) : Promise.resolve(7)),
      1,
    );
    expect([answer, asked]).toEqual([7, 3]);
    await expect(patiently(() => Promise.reject(new Error('no such account')), 1)).rejects.toThrow(
      'no such account',
    );
  });

  it('tells its own errors from the token’s', () => {
    expect(explain('HostError: Error(Contract, #110)').message).toMatch(/counts as Sell/);
    expect(explain('HostError: Error(Contract, #113)').message).toMatch(/below the price/);
    expect(explain('HostError: Error(Contract, #13)').message).toMatch(/trustline/);
    expect(explain('HostError: Error(Contract, #10)').message).toMatch(/does not hold enough/);
    expect(explain('something else\nsecond line').message).toBe(
      'The network refused it: something else',
    );
  });
});
