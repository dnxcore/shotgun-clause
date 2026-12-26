// Test tokens for anyone who wants to try it. The issuer keeps standing offers on the test
// network's exchange that sell both tokens for test XLM, so the page needs no secret key: a
// founder buys their test shares and test dollars with the XLM that friendbot gave them.
import { Asset, Operation, type xdr } from '@stellar/stellar-sdk';
import type { Chain, Sent } from './client.ts';
import type { Deployment } from './deployment.ts';
import type { Signer } from './signer.ts';
import { formatAmount } from '../model.ts';

export interface Want {
  signer: Signer;
  shares: bigint;
  cash: bigint;
}

/** XLM for one token on the standing offers. */
export const PRICE_IN_XLM = '0.001';
/** The most of either token handed out at once: well within friendbot's XLM. */
export const MOST = 1_000_000n * 10_000_000n;

function assetAmount(raw: bigint): string {
  return formatAmount(raw).replaceAll(',', '');
}

/** Trustlines for both tokens, and as much of each as was asked for, in one transaction. */
export function getTestTokens(chain: Chain, deployment: Deployment, wants: Want[]): Promise<Sent> {
  const shares = new Asset(deployment.shares.code, deployment.shares.issuer);
  const cash = new Asset(deployment.cash.code, deployment.cash.issuer);
  const operations: xdr.Operation[] = [];
  for (const want of wants) {
    const source = want.signer.publicKey;
    for (const [asset, amount] of [
      [shares, want.shares],
      [cash, want.cash],
    ] as const) {
      operations.push(Operation.changeTrust({ asset, source }));
      if (amount <= 0n) continue;
      operations.push(
        Operation.pathPaymentStrictReceive({
          sendAsset: Asset.native(),
          // A little over the offer's price, so rounding cannot fail it.
          sendMax: assetAmount(amount / 900n + 10_000_000n),
          destination: source,
          destAsset: asset,
          destAmount: assetAmount(amount),
          source,
        }),
      );
    }
  }
  return chain.sendClassic(
    wants.map((want) => want.signer),
    operations,
  );
}
