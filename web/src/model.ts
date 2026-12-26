// What an agreement means, with no network and no React, so that it can be tested on its own.

/** The same numbers as `Status` in the contract. */
export const Status = {
  Proposed: 0,
  Active: 1,
  Offered: 2,
  Sold: 3,
  SoldBySilence: 4,
  Bought: 5,
  Cancelled: 6,
  Unwound: 7,
} as const;
export type Status = (typeof Status)[keyof typeof Status];

export interface Owed {
  shares: bigint;
  cash: bigint;
}

export interface Agreement {
  founderA: string;
  founderB: string;
  shareToken: string;
  cashToken: string;
  /** Base units in one whole share. */
  shareUnit: bigint;
  sharesA: bigint;
  sharesB: bigint;
  answerWindow: number;
  status: Status;
  offeror: string | null;
  price: bigint;
  /** Ledger time in seconds; answers are accepted up to and including it. */
  deadline: number;
  backed: bigint;
  owedA: Owed;
  owedB: Owed;
  unwindA: boolean;
  unwindB: boolean;
  createdLedger: number;
  signedLedger: number;
  offeredLedger: number;
  closedLedger: number;
}

export interface Snapshot {
  agreement: Agreement;
  /** The ledger's clock when this was read. */
  now: number;
}

/** Stellar assets have seven decimal places. */
export const UNIT = 10_000_000n;

/** Reads "1,234.5" as base units. Null for anything else, and for zero or less. */
export function parseAmount(text: string): bigint | null {
  const match = /^\s*(\d{1,12})(?:\.(\d{1,7}))?\s*$/.exec(text.replaceAll(',', ''));
  if (!match) return null;
  const amount = BigInt(match[1]!) * UNIT + BigInt((match[2] ?? '').padEnd(7, '0'));
  return amount > 0n ? amount : null;
}

export function formatAmount(raw: bigint, unit = UNIT, minimumDecimals = 0): string {
  const sign = raw < 0n ? '-' : '';
  const size = raw < 0n ? -raw : raw;
  const places = unit.toString().length - 1;
  const whole = (size / unit).toLocaleString('en-US');
  let part = (size % unit).toString().padStart(places, '0').slice(0, places).replace(/0+$/, '');
  if (part) part = part.padEnd(minimumDecimals, '0');
  return `${sign}${whole}${part ? `.${part}` : ''}`;
}

export function money(raw: bigint): string {
  return `$${formatAmount(raw, UNIT, 2)}`;
}

/** The contract's rounding: up to the next base unit, so a seller is never paid short. */
export function cost(shares: bigint, price: bigint, unit: bigint): bigint {
  const total = shares * price;
  return total / unit + (total % unit === 0n ? 0n : 1n);
}

/** What naming `price` would lock, and what the other founder would pay to buy instead. */
export function quote(
  agreement: Agreement,
  offeror: string,
  price: bigint,
): { lock: bigint; buy: bigint } {
  const first = offeror === agreement.founderA;
  const own = first ? agreement.sharesA : agreement.sharesB;
  const other = first ? agreement.sharesB : agreement.sharesA;
  return {
    lock: cost(other, price, agreement.shareUnit),
    buy: cost(own, price, agreement.shareUnit),
  };
}

export function otherFounder(agreement: Agreement, founder: string): string {
  return founder === agreement.founderA ? agreement.founderB : agreement.founderA;
}

/** The founder who has to answer the price, if one is named. */
export function answererOf(agreement: Agreement): string | null {
  return agreement.offeror ? otherFounder(agreement, agreement.offeror) : null;
}

export function isFounder(agreement: Agreement, who: string): boolean {
  return who === agreement.founderA || who === agreement.founderB;
}

export function stakeOf(agreement: Agreement, founder: string): bigint {
  return founder === agreement.founderA ? agreement.sharesA : agreement.sharesB;
}

export function owedTo(agreement: Agreement, founder: string): Owed {
  return founder === agreement.founderA ? agreement.owedA : agreement.owedB;
}

/** Shares of this founder's that the contract is holding. */
export function escrowedShares(agreement: Agreement, founder: string): bigint {
  switch (agreement.status) {
    case Status.Proposed:
      return founder === agreement.founderA ? agreement.sharesA : 0n;
    case Status.Active:
    case Status.Offered:
      return stakeOf(agreement, founder);
    default:
      return 0n;
  }
}

/** Cash this founder has locked behind the price they named. */
export function lockedCash(agreement: Agreement, founder: string): bigint {
  if (agreement.status !== Status.Offered || agreement.offeror !== founder) return 0n;
  return quote(agreement, founder, agreement.price).lock;
}

export function isSale(status: Status): boolean {
  return status === Status.Sold || status === Status.SoldBySilence;
}

export function isClosed(status: Status): boolean {
  return status >= Status.Sold;
}

/**
 * Where the deadline stands. In the last few seconds an answer can no longer be relied on to
 * reach a ledger in time, so the page says so rather than offering the buttons.
 */
export const TOO_LATE_MARGIN = 6;

export type Clock = 'open' | 'closing' | 'passed';

export function clockState(deadline: number, now: number): Clock {
  if (now > deadline) return 'passed';
  return deadline - now <= TOO_LATE_MARGIN ? 'closing' : 'open';
}

export function duration(seconds: number): string {
  if (seconds >= 2 * 86_400) return `${Math.round(seconds / 86_400)} days`;
  if (seconds >= 2 * 3600) return `${Math.round(seconds / 3600)} hours`;
  if (seconds >= 2 * 60) return `${Math.round(seconds / 60)} minutes`;
  return `${Math.max(0, Math.round(seconds))} seconds`;
}

export function countdown(seconds: number): string {
  if (seconds >= 2 * 86_400) return duration(seconds);
  const left = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(left / 3600);
  const minutes = Math.floor((left % 3600) / 60);
  const rest = String(left % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/** A demo deadline is anything too short to be a real agreement. */
export function isDemoWindow(seconds: number): boolean {
  return seconds < 86_400;
}

export function short(address: string): string {
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

/** What the settlement did for one founder, in words. Null while nothing has settled. */
export function outcomeFor(
  agreement: Agreement,
  founder: string,
  shares: (raw: bigint) => string,
  cash: (raw: bigint) => string,
): string | null {
  const { status, offeror, price } = agreement;
  if (status === Status.Unwound) return `Took ${shares(stakeOf(agreement, founder))} shares back`;
  if (!offeror || !(isSale(status) || status === Status.Bought)) return null;
  const { lock, buy } = quote(agreement, offeror, price);
  const own = shares(stakeOf(agreement, founder));
  const theirs = shares(stakeOf(agreement, otherFounder(agreement, founder)));
  const named = founder === offeror;
  if (status === Status.Bought) {
    return named
      ? `Sold ${own} shares for ${cash(buy)}, and got the locked ${cash(lock)} back`
      : `Bought ${theirs} shares for ${cash(buy)}`;
  }
  return named
    ? `Bought ${theirs} shares for ${cash(lock)}`
    : `Sold ${own} shares for ${cash(lock)}`;
}
