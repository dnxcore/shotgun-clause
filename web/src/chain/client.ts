import {
  Account,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  rpc,
  scValToNative,
  type Transaction,
  type xdr,
} from '@stellar/stellar-sdk';
import { ChainError, explain, messageOf, patiently } from './errors.ts';
import type { Network } from './network.ts';
import type { Signer } from './signer.ts';

export interface Sent {
  hash: string;
  ledger: number;
  /** The contract's return value, as plain JavaScript. */
  value: unknown;
}

const INCLUSION_FEE = String(Number(BASE_FEE) * 100);
/** How long a signed transaction stays valid, in seconds. */
const VALID_FOR = 90;

export class Chain {
  readonly network: Network;
  readonly server: rpc.Server;

  constructor(network: Network) {
    this.network = network;
    this.server = new rpc.Server(network.rpcUrl, { allowHttp: network.name === 'local' });
  }

  private builder(account: Account): TransactionBuilder {
    return new TransactionBuilder(account, {
      fee: INCLUSION_FEE,
      networkPassphrase: this.network.passphrase,
    });
  }

  /** Calls a function without sending a transaction. Nothing is signed or charged. */
  async view(contractId: string, method: string, args: xdr.ScVal[] = []): Promise<unknown> {
    const nobody = new Account(Keypair.random().publicKey(), '0');
    const call = new Contract(contractId).call(method, ...args);
    const transaction = this.builder(nobody).addOperation(call).setTimeout(VALID_FOR).build();
    const result = await patiently(() => this.server.simulateTransaction(transaction));
    if (rpc.Api.isSimulationError(result)) throw explain(result.error);
    return result.result ? scValToNative(result.result.retval) : undefined;
  }

  /**
   * Simulates, signs and sends one contract operation, then waits for it to be in a ledger.
   *
   * A transaction is prepared against the ledger as it was a few seconds earlier. If it then
   * fails on the network (someone backed the buyer in between, say), nothing was applied, and it
   * is safe to prepare it once more. A second simulation reports the contract's own reason.
   */
  async send(signer: Signer, operation: xdr.Operation): Promise<Sent> {
    for (let attempt = 1; ; attempt++) {
      const account = await patiently(() => this.server.getAccount(signer.publicKey));
      const transaction = this.builder(account)
        .addOperation(operation)
        .setTimeout(VALID_FOR)
        .build();
      let prepared: Transaction;
      try {
        prepared = await patiently(() => this.server.prepareTransaction(transaction));
      } catch (error) {
        throw explain(messageOf(error));
      }
      const signed = await signer.sign(prepared, this.network.passphrase);
      const sent = await this.submit(signed);
      if (sent) return sent;
      if (attempt >= 2) throw new ChainError('The transaction failed on the network.');
    }
  }

  /**
   * Sends ordinary (non-contract) operations in one transaction. Every account that an operation
   * spends from has to be among the signers; the first one pays the fee.
   */
  async sendClassic(signers: Signer[], operations: xdr.Operation[]): Promise<Sent> {
    const [source] = signers;
    if (!source) throw new ChainError('Nobody to sign.');
    for (let attempt = 1; ; attempt++) {
      const account = await patiently(() => this.server.getAccount(source.publicKey));
      const builder = this.builder(account).setTimeout(VALID_FOR);
      for (const operation of operations) builder.addOperation(operation);
      let transaction = builder.build();
      for (const signer of signers) {
        transaction = await signer.sign(transaction, this.network.passphrase);
      }
      const sent = await this.submit(transaction);
      if (sent) return sent;
      if (attempt >= 2) throw new ChainError('The transaction failed on the network.');
    }
  }

  /** Returns null when the transaction reached a ledger and failed there, or was turned away. */
  private async submit(transaction: Transaction): Promise<Sent | null> {
    // Sending the same signed transaction twice cannot apply it twice.
    let sent = await patiently(() => this.server.sendTransaction(transaction));
    for (let tries = 0; sent.status === 'TRY_AGAIN_LATER' && tries < 3; tries++) {
      await sleep(3000);
      sent = await patiently(() => this.server.sendTransaction(transaction));
    }
    if (sent.status === 'ERROR' || sent.status === 'TRY_AGAIN_LATER') {
      await sleep(3000);
      return null;
    }
    const done = await patiently(() =>
      this.server.pollTransaction(sent.hash, { attempts: VALID_FOR, sleepStrategy: () => 1000 }),
    );
    if (done.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
      throw new ChainError(`Still waiting for transaction ${sent.hash}. Reload before retrying.`);
    }
    if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) return null;
    return {
      hash: sent.hash,
      ledger: done.ledger,
      value:
        'returnValue' in done && done.returnValue ? scValToNative(done.returnValue) : undefined,
    };
  }

  /** Creates and funds a test account. */
  async fund(publicKey: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await fetch(`${this.network.friendbotUrl}?addr=${publicKey}`);
        if (response.ok) break;
        // Friendbot answers 400 for an account that already has its money.
        if (await this.exists(publicKey)) return;
        throw new Error(`Friendbot answered ${response.status}`);
      } catch (error) {
        if (attempt >= 5) {
          throw new ChainError(`Could not fund a test account. ${String(error)}`);
        }
        await sleep(2000 * attempt);
      }
    }
    for (let attempt = 0; attempt < 30; attempt++) {
      if (await this.exists(publicKey)) return;
      await sleep(1000);
    }
    throw new ChainError('The new test account did not appear on the network.');
  }

  async exists(publicKey: string): Promise<boolean> {
    try {
      await this.server.getAccount(publicKey);
      return true;
    } catch {
      return false;
    }
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
