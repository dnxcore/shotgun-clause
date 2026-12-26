// Checks the recorded testnet runs against the network itself. Sends nothing and needs no key.
//
//   npm run verify
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { Contract, contract as soroban, xdr } from '@stellar/stellar-sdk';
import { Clause, balanceOf } from '../web/src/chain/clause.ts';
import type { Deployment } from '../web/src/chain/deployment.ts';
import { chosenNetwork, codeKey, connect } from './lib.ts';

const network = chosenNetwork();
const chain = connect(network);
const deployment = JSON.parse(readFileSync(`deployments/${network}.json`, 'utf8')) as Deployment;
const clause = new Clause(chain, deployment.contract);
let failures = 0;

function check(ok: boolean, what: string): void {
  console.log(`${ok ? '  ok  ' : '  FAIL'} ${what}`);
  if (!ok) failures++;
}

console.log(`The contract ${deployment.contract}`);
const running = await chain.server.getContractWasmByContractId(deployment.contract);
const runningHash = createHash('sha256').update(running).digest('hex');
check(runningHash === deployment.wasmHash, `runs Wasm ${deployment.wasmHash}`);
const built = 'target/wasm32v1-none/release/shotgun_clause_agreement.wasm';
if (existsSync(built)) {
  const builtHash = createHash('sha256').update(readFileSync(built)).digest('hex');
  console.log(
    builtHash === runningHash
      ? '  ok   your own build of the source has the same hash'
      : `  note your build hashes to ${builtHash} (another toolchain or platform)`,
  );
}
const functions = soroban.Spec.fromWasm(Buffer.from(running))
  .funcs()
  .map((f) => f.name.toString())
  .sort()
  .join();
check(
  functions ===
    'back,backing,buy,cancel,claim,consent_unwind,get,offer,propose,quote,sell,settle,sign,withdraw',
  `exports only: ${functions.replaceAll(',', ', ')} (no administrator, no upgrade)`,
);

async function succeeded(hash: string): Promise<boolean> {
  // Horizon keeps history; the RPC server forgets transactions after a few days.
  if (network === 'testnet') {
    const response = await fetch(`https://horizon-testnet.stellar.org/transactions/${hash}`);
    return response.ok && ((await response.json()) as { successful: boolean }).successful;
  }
  return (await chain.server.getTransaction(hash)).status === 'SUCCESS';
}

for (const run of deployment.record) {
  console.log(run.title);
  for (const { what, hash } of run.steps) {
    check(await succeeded(hash), `${hash.slice(0, 8)} ${what}`);
  }
  const { agreement } = await clause.read(BigInt(run.id));
  check(
    agreement.status === run.end.status &&
      agreement.founderA === run.founderA &&
      agreement.founderB === run.founderB,
    `agreement ${run.id} is in state ${run.end.status} in the contract`,
  );
  const held = async (token: string, holder: string) =>
    String((await balanceOf(chain, token, holder)) ?? 0n);
  const now = [
    await held(deployment.shares.contract, run.founderA),
    await held(deployment.shares.contract, run.founderB),
    await held(deployment.cash.contract, run.founderA),
    await held(deployment.cash.contract, run.founderB),
  ].join();
  const { sharesA, sharesB, cashA, cashB } = run.end;
  check(now === [sharesA, sharesB, cashA, cashB].join(), 'the founders hold what was recorded');
}

console.log('Lifetimes');
const latest = await chain.server.getLatestLedger();
const age = (Date.now() - Date.parse(deployment.deployedAt)) / 86_400_000;
const keys: [string, xdr.LedgerKey][] = [
  ['contract', new Contract(deployment.contract).getFootprint()],
  ['code', codeKey(deployment.wasmHash)],
  ['share token', new Contract(deployment.shares.contract).getFootprint()],
  ['cash token', new Contract(deployment.cash.contract).getFootprint()],
];
let shortest = { days: Infinity, what: 'nothing' };
for (const [what, key] of keys) {
  const { entries } = await chain.server.getLedgerEntries(key);
  const liveUntil = entries[0]?.liveUntilLedgerSeq ?? 0;
  // Testnet closes a ledger about every five seconds.
  const days = age + ((liveUntil - latest.sequence) * 5) / 86_400;
  if (!entries[0] || !Number.isFinite(days)) shortest = { days: 0, what: `${what} (not found)` };
  else if (days < shortest.days) shortest = { days, what };
}
// A private network has its own, shorter limits.
const wanted = network === 'testnet' ? 120 : 0.1;
check(
  shortest.days >= wanted,
  `${keys.length} entries live ${Math.floor(shortest.days)} days or more from deployment ` +
    `(shortest: ${shortest.what}, at 5 s a ledger)`,
);

console.log(failures ? `\n${failures} check(s) failed.` : '\nEverything checks out.');
process.exit(failures ? 1 : 0);
