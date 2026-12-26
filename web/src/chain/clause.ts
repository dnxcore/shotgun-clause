// Calls to the agreement contract (contracts/agreement), typed.
import { Address, Contract, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import type { Chain, Sent } from './client.ts';
import { ChainError, NOT_PASSED } from './errors.ts';
import { sleep } from './client.ts';
import type { Signer } from './signer.ts';
import type { Agreement, Snapshot, Status } from '../model.ts';

const address = (value: string): xdr.ScVal => new Address(value).toScVal();
const i128 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'i128' });
const u64 = (value: bigint): xdr.ScVal => nativeToScVal(value, { type: 'u64' });

/** A random id: nobody else's agreement can be in the way. */
export function newId(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return bytes.reduce((id, byte) => (id << 8n) | BigInt(byte), 0n);
}

interface RawAgreement {
  founder_a: string;
  founder_b: string;
  share_token: string;
  cash_token: string;
  share_unit: bigint;
  shares_a: bigint;
  shares_b: bigint;
  answer_window: bigint;
  status: number;
  offeror: string | null | undefined;
  price: bigint;
  deadline: bigint;
  backed: bigint;
  owed_a: { shares: bigint; cash: bigint };
  owed_b: { shares: bigint; cash: bigint };
  unwind_a: boolean;
  unwind_b: boolean;
  created_ledger: number;
  signed_ledger: number;
  offered_ledger: number;
  closed_ledger: number;
}

export function toAgreement(raw: RawAgreement): Agreement {
  return {
    founderA: raw.founder_a,
    founderB: raw.founder_b,
    shareToken: raw.share_token,
    cashToken: raw.cash_token,
    shareUnit: raw.share_unit,
    sharesA: raw.shares_a,
    sharesB: raw.shares_b,
    answerWindow: Number(raw.answer_window),
    status: raw.status as Status,
    offeror: raw.offeror ?? null,
    price: raw.price,
    deadline: Number(raw.deadline),
    backed: raw.backed,
    owedA: raw.owed_a,
    owedB: raw.owed_b,
    unwindA: raw.unwind_a,
    unwindB: raw.unwind_b,
    createdLedger: raw.created_ledger,
    signedLedger: raw.signed_ledger,
    offeredLedger: raw.offered_ledger,
    closedLedger: raw.closed_ledger,
  };
}

export class Clause {
  readonly chain: Chain;
  readonly id: string;

  constructor(chain: Chain, contractId: string) {
    this.chain = chain;
    this.id = contractId;
  }

  private call(who: Signer, method: string, ...args: xdr.ScVal[]): Promise<Sent> {
    return this.chain.send(who, new Contract(this.id).call(method, ...args));
  }

  async read(id: bigint): Promise<Snapshot> {
    const raw = (await this.chain.view(this.id, 'get', [u64(id)])) as {
      agreement: RawAgreement;
      now: bigint;
    };
    return { agreement: toAgreement(raw.agreement), now: Number(raw.now) };
  }

  async backing(id: bigint, from: string): Promise<bigint> {
    return (await this.chain.view(this.id, 'backing', [u64(id), address(from)])) as bigint;
  }

  propose(
    who: Signer,
    id: bigint,
    terms: {
      founderB: string;
      shareToken: string;
      cashToken: string;
      sharesA: bigint;
      sharesB: bigint;
      answerWindow: number;
    },
  ): Promise<Sent> {
    return this.call(
      who,
      'propose',
      u64(id),
      address(who.publicKey),
      address(terms.founderB),
      address(terms.shareToken),
      address(terms.cashToken),
      i128(terms.sharesA),
      i128(terms.sharesB),
      u64(BigInt(terms.answerWindow)),
    );
  }

  sign(who: Signer, id: bigint): Promise<Sent> {
    return this.call(who, 'sign', u64(id));
  }

  cancel(who: Signer, id: bigint): Promise<Sent> {
    return this.call(who, 'cancel', u64(id));
  }

  offer(who: Signer, id: bigint, price: bigint): Promise<Sent> {
    return this.call(who, 'offer', u64(id), address(who.publicKey), i128(price));
  }

  back(who: Signer, id: bigint, amount: bigint): Promise<Sent> {
    return this.call(who, 'back', u64(id), address(who.publicKey), i128(amount));
  }

  sell(who: Signer, id: bigint): Promise<Sent> {
    return this.call(who, 'sell', u64(id));
  }

  /** `pay` is the buyer's own money; backing covers the rest. */
  buy(who: Signer, id: bigint, pay: bigint): Promise<Sent> {
    return this.call(who, 'buy', u64(id), i128(pay));
  }

  /**
   * Turns silence into the sale. Anyone may send it. Straight after the deadline the network's
   * clock can still be a ledger behind, so that one refusal is waited out.
   */
  async settle(who: Signer, id: bigint): Promise<Sent> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.call(who, 'settle', u64(id));
      } catch (error) {
        const early = error instanceof ChainError && error.code === NOT_PASSED;
        if (!early || attempt >= 6) throw error;
        await sleep(3000);
      }
    }
  }

  withdraw(who: Signer, id: bigint, from: string): Promise<Sent> {
    return this.call(who, 'withdraw', u64(id), address(from));
  }

  claim(who: Signer, id: bigint, founder: string): Promise<Sent> {
    return this.call(who, 'claim', u64(id), address(founder));
  }

  consentUnwind(who: Signer, id: bigint, agrees: boolean): Promise<Sent> {
    return this.call(
      who,
      'consent_unwind',
      u64(id),
      address(who.publicKey),
      xdr.ScVal.scvBool(agrees),
    );
  }

  /** The transaction that changed this agreement in `ledger`, while the RPC server keeps it. */
  async transactionAt(id: bigint, ledger: number): Promise<string | null> {
    if (!ledger) return null;
    try {
      const found = await this.chain.server.getEvents({
        startLedger: ledger,
        endLedger: ledger + 1,
        filters: [
          { type: 'contract', contractIds: [this.id], topics: [['*', u64(id).toXDR('base64')]] },
        ],
        limit: 10,
      });
      return found.events.at(-1)?.txHash ?? null;
    } catch {
      // Older than the server keeps events.
      return null;
    }
  }
}

/** A token balance. Null means the account cannot hold it yet (no trustline). */
export async function balanceOf(
  chain: Chain,
  token: string,
  holder: string,
): Promise<bigint | null> {
  try {
    return (await chain.view(token, 'balance', [address(holder)])) as bigint;
  } catch (error) {
    if (error instanceof ChainError && /trustline/i.test(error.message)) return null;
    throw error;
  }
}
