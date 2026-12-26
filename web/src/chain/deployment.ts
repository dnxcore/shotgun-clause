/** What `npm run deploy` writes to deployments/<network>.json. No secrets: public ids only. */
export interface Deployment {
  network: 'testnet' | 'local';
  deployedAt: string;
  /** The agreement contract, and the hex hash of its Wasm. */
  contract: string;
  wasmHash: string;
  /** Test tokens: ordinary Stellar assets and their token contracts. */
  shares: TestAsset;
  cash: TestAsset;
  /** Recorded runs of the whole product, for anyone to check. */
  record: Run[];
}

export interface TestAsset {
  code: string;
  issuer: string;
  contract: string;
}

export interface Run {
  title: string;
  /** The agreement's id in the contract. */
  id: string;
  founderA: string;
  founderB: string;
  backer: string | null;
  steps: { what: string; hash: string }[];
  /** Where it ended: see `Status` in web/src/model.ts, and each founder's balances. */
  end: {
    status: number;
    sharesA: string;
    sharesB: string;
    cashA: string;
    cashB: string;
  };
}
