// The replayable demo: two founders, a third account, and an agreement with a price already named.
import { Keypair } from '@stellar/stellar-sdk';
import { newId } from './chain/clause.ts';
import type { Sent } from './chain/client.ts';
import { getTestTokens } from './chain/market.ts';
import { keySigner } from './chain/signer.ts';
import { chain, clause, deployment } from './config.ts';
import { UNIT, cost } from './model.ts';
import type { DemoSession } from './session.ts';

export interface DemoConfig {
  /** Asha's and Ben's whole shares. */
  split: '500/500' | '600/400';
  /** Whether Ben holds enough cash to buy, or needs another account to back them. */
  benCanPay: boolean;
  /** Seconds Ben has to answer. */
  window: number;
  /** Asha's price per share, in base units of test dollars. */
  price: string;
}

export const DEFAULT_CONFIG: DemoConfig = {
  split: '500/500',
  benCanPay: true,
  window: 300,
  price: String(UNIT),
};

export function demoAmounts(config: DemoConfig) {
  const [a, b] = config.split.split('/').map((n) => BigInt(n) * UNIT) as [bigint, bigint];
  const price = BigInt(config.price);
  const lock = cost(b, price, UNIT);
  const buy = cost(a, price, UNIT);
  return {
    sharesA: a,
    sharesB: b,
    price,
    ashaCash: lock,
    benCash: config.benCanPay ? buy + 100n * UNIT : buy / 5n,
    chenCash: buy,
  };
}

export const STEPS = [
  'Make three test accounts',
  'Get test shares and test dollars',
  'Asha proposes and deposits their shares',
  'Ben signs and deposits their shares',
  'Asha names a price and locks the cash',
] as const;
export type Step = (typeof STEPS)[number];

/** Runs the set-up, reporting each step as it completes. */
export async function setUp(
  config: DemoConfig,
  done: (step: Step, hash: string | null) => void,
): Promise<DemoSession> {
  const pairs = [Keypair.random(), Keypair.random(), Keypair.random()] as const;
  const [asha, ben, chen] = pairs.map((pair) => keySigner(pair.secret())) as [
    ReturnType<typeof keySigner>,
    ReturnType<typeof keySigner>,
    ReturnType<typeof keySigner>,
  ];
  await Promise.all(pairs.map((pair) => chain.fund(pair.publicKey())));
  done(STEPS[0], null);

  const amounts = demoAmounts(config);
  const txs: Record<string, string> = {};
  const record = async (step: Step, sent: Promise<Sent>) => {
    const { hash } = await sent;
    txs[step] = hash;
    done(step, hash);
  };
  await record(
    STEPS[1],
    getTestTokens(chain, deployment, [
      { signer: asha, shares: amounts.sharesA, cash: amounts.ashaCash },
      { signer: ben, shares: amounts.sharesB, cash: amounts.benCash },
      { signer: chen, shares: 0n, cash: amounts.chenCash },
    ]),
  );
  const id = newId();
  await record(
    STEPS[2],
    clause.propose(asha, id, {
      founderB: ben.publicKey,
      shareToken: deployment.shares.contract,
      cashToken: deployment.cash.contract,
      sharesA: amounts.sharesA,
      sharesB: amounts.sharesB,
      answerWindow: config.window,
    }),
  );
  await record(STEPS[3], clause.sign(ben, id));
  await record(STEPS[4], clause.offer(asha, id, amounts.price));
  return {
    id: String(id),
    asha: pairs[0].secret(),
    ben: pairs[1].secret(),
    chen: pairs[2].secret(),
    config,
    txs,
  };
}
