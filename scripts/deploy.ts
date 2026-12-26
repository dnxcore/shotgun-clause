// Puts Shotgun Clause on a network and records four full runs of it.
//
//   stellar contract build
//   npm run deploy                 # testnet
//   npm run deploy -- local        # the private network from `npm run local`
//
// Every account is made for this run and funded by friendbot. No key is kept.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Address, Asset, Contract, Operation } from '@stellar/stellar-sdk';
import { Clause, balanceOf, newId } from '../web/src/chain/clause.ts';
import { sleep, type Sent } from '../web/src/chain/client.ts';
import type { Deployment, Run, TestAsset } from '../web/src/chain/deployment.ts';
import { getTestTokens, PRICE_IN_XLM } from '../web/src/chain/market.ts';
import type { Signer } from '../web/src/chain/signer.ts';
import { UNIT } from '../web/src/model.ts';
import { chosenNetwork, codeKey, connect, extendTtl, fromHex, newAccount } from './lib.ts';

const network = chosenNetwork();
const chain = connect(network);
const WINDOW = 60;

console.log(`Deploying to ${network}`);
const issuer = await newAccount(chain);

const wasm = readFileSync('target/wasm32v1-none/release/shotgun_clause_agreement.wasm');
const uploaded = await chain.send(issuer, Operation.uploadContractWasm({ wasm }));
const wasmHash = Buffer.from(uploaded.value as Uint8Array).toString('hex');
const contract = (
  await chain.send(
    issuer,
    Operation.createCustomContract({
      address: new Address(issuer.publicKey),
      wasmHash: fromHex(wasmHash),
    }),
  )
).value as string;
console.log(`  contract ${contract}`);

// Two classic test assets, their token contracts, and a standing offer selling each for test XLM.
async function testAsset(code: string): Promise<TestAsset> {
  const asset = new Asset(code, issuer.publicKey);
  await chain.send(issuer, Operation.createStellarAssetContract({ asset }));
  await chain.sendClassic(
    [issuer],
    [
      Operation.manageSellOffer({
        selling: asset,
        buying: Asset.native(),
        amount: '900000000000',
        price: PRICE_IN_XLM,
      }),
    ],
  );
  console.log(`  ${code} ${asset.contractId(chain.network.passphrase)}`);
  return { code, issuer: issuer.publicKey, contract: asset.contractId(chain.network.passphrase) };
}
const shares = await testAsset('STUDIO');
const cash = await testAsset('TESTUSD');

await extendTtl(chain, issuer, [
  codeKey(wasmHash),
  new Contract(contract).getFootprint(),
  new Contract(shares.contract).getFootprint(),
  new Contract(cash.contract).getFootprint(),
]);
console.log('  lifetimes extended');

const deployment: Deployment = {
  network,
  deployedAt: new Date().toISOString(),
  contract,
  wasmHash,
  shares,
  cash,
  record: [],
};
const clause = new Clause(chain, contract);

interface Cast {
  asha: Signer;
  ben: Signer;
  chen: Signer;
}

/** Two funded founders (and a third account) holding the tokens a run needs. */
async function cast(wants: {
  asha: [bigint, bigint];
  ben: [bigint, bigint];
  chen?: bigint;
}): Promise<Cast> {
  const [asha, ben, chen] = await Promise.all([
    newAccount(chain),
    newAccount(chain),
    newAccount(chain),
  ]);
  await getTestTokens(chain, deployment, [
    { signer: asha, shares: wants.asha[0] * UNIT, cash: wants.asha[1] * UNIT },
    { signer: ben, shares: wants.ben[0] * UNIT, cash: wants.ben[1] * UNIT },
    ...(wants.chen ? [{ signer: chen, shares: 0n, cash: wants.chen * UNIT }] : []),
  ]);
  return { asha, ben, chen };
}

async function run(
  title: string,
  who: Cast,
  backed: boolean,
  play: (id: bigint, step: (what: string, sent: Promise<Sent>) => Promise<void>) => Promise<void>,
): Promise<void> {
  console.log(title);
  const id = newId();
  const steps: Run['steps'] = [];
  await play(id, async (what, sent) => {
    const { hash } = await sent;
    steps.push({ what, hash });
    console.log(`  ${what}: ${hash}`);
  });
  const { agreement } = await clause.read(id);
  const held = async (token: string, signer: Signer) =>
    String((await balanceOf(chain, token, signer.publicKey)) ?? 0n);
  deployment.record.push({
    title,
    id: String(id),
    founderA: who.asha.publicKey,
    founderB: who.ben.publicKey,
    backer: backed ? who.chen.publicKey : null,
    steps,
    end: {
      status: agreement.status,
      sharesA: await held(shares.contract, who.asha),
      sharesB: await held(shares.contract, who.ben),
      cashA: await held(cash.contract, who.asha),
      cashB: await held(cash.contract, who.ben),
    },
  });
}

const terms = (ben: Signer, sharesA: bigint, sharesB: bigint) => ({
  founderB: ben.publicKey,
  shareToken: shares.contract,
  cashToken: cash.contract,
  sharesA: sharesA * UNIT,
  sharesB: sharesB * UNIT,
  answerWindow: WINDOW * 10,
});

async function sale(): Promise<void> {
  const who = await cast({ asha: [500n, 500n], ben: [500n, 0n] });
  await run('Sell: Asha names $1 a share and Ben sells', who, false, async (id, step) => {
    await step(
      'Asha proposes 500/500 and deposits 500 shares',
      clause.propose(who.asha, id, terms(who.ben, 500n, 500n)),
    );
    await step('Ben signs and deposits 500 shares', clause.sign(who.ben, id));
    await step('Asha names $1 a share and locks $500', clause.offer(who.asha, id, UNIT));
    await step('Ben sells: 1,000 shares to Asha and $500 to Ben', clause.sell(who.ben, id));
  });
}

async function backedPurchase(): Promise<void> {
  const who = await cast({ asha: [600n, 800n], ben: [400n, 200n], chen: 1000n });
  await run('Buy: 60/40, and another account backs Ben', who, true, async (id, step) => {
    await step(
      'Asha proposes 600/400 and deposits 600 shares',
      clause.propose(who.asha, id, terms(who.ben, 600n, 400n)),
    );
    await step('Ben signs and deposits 400 shares', clause.sign(who.ben, id));
    await step('Asha names $2 a share and locks $800', clause.offer(who.asha, id, 2n * UNIT));
    await step('Chen puts up $1,000 towards Ben buying', clause.back(who.chen, id, 1000n * UNIT));
    await step(
      'Ben buys with $200 of their own: 1,000 shares to Ben and $2,000 to Asha',
      clause.buy(who.ben, id, 200n * UNIT),
    );
  });
}

async function silence(): Promise<void> {
  const who = await cast({ asha: [500n, 500n], ben: [500n, 0n] });
  const cashAsset = new Asset(cash.code, cash.issuer);
  const trust = (limit?: string) =>
    chain.sendClassic(
      [who.ben],
      [Operation.changeTrust({ asset: cashAsset, ...(limit ? { limit } : {}) })],
    );
  await run(
    'Silence: no answer counts as Sell, even with Ben unable to receive the money',
    who,
    false,
    async (id, step) => {
      await step(
        'Asha proposes 500/500 with a 60-second window',
        clause.propose(who.asha, id, { ...terms(who.ben, 500n, 500n), answerWindow: WINDOW }),
      );
      await step('Ben signs', clause.sign(who.ben, id));
      await step('Asha names $1 a share and locks $500', clause.offer(who.asha, id, UNIT));
      await step('Ben removes their cash trustline to block the payment', trust('0'));
      const { agreement, now } = await clause.read(id);
      const wait = agreement.deadline - now + 6;
      console.log(`  waiting ${wait}s for the deadline`);
      await sleep(wait * 1000);
      await step(
        'Asha submits it after the deadline: the shares move, the $500 is held for Ben',
        clause.settle(who.asha, id),
      );
      await step('Ben adds the trustline back', trust());
      await step('Ben collects the $500', clause.claim(who.ben, id, who.ben.publicKey));
    },
  );
}

async function unwind(): Promise<void> {
  const who = await cast({ asha: [500n, 0n], ben: [500n, 0n] });
  await run('Unwind: both agree to call it off before any price', who, false, async (id, step) => {
    await step('Asha proposes 500/500', clause.propose(who.asha, id, terms(who.ben, 500n, 500n)));
    await step('Ben signs', clause.sign(who.ben, id));
    await step('Asha agrees to unwind', clause.consentUnwind(who.asha, id, true));
    await step(
      'Ben agrees: each gets their own shares back',
      clause.consentUnwind(who.ben, id, true),
    );
  });
}

// The silence run waits out its deadline, so it goes last.
await sale();
await backedPurchase();
await unwind();
await silence();

mkdirSync('deployments', { recursive: true });
writeFileSync(`deployments/${network}.json`, `${JSON.stringify(deployment, null, 2)}\n`);
console.log(`Wrote deployments/${network}.json`);
