// What this browser remembers. The test keys hold worthless test money and stay in localStorage.
import { deployment } from './config.ts';
import type { DemoConfig } from './demo.ts';

export interface DemoSession {
  id: string;
  asha: string;
  ben: string;
  chen: string;
  config: DemoConfig;
  txs: Record<string, string>;
}

// Keyed by contract, so that a new deployment starts from a clean page.
const prefix = `shotgun-clause:${deployment.network}:${deployment.contract.slice(0, 8)}`;

function load<T>(name: string, fallback: T): T {
  try {
    const value = JSON.parse(localStorage.getItem(`${prefix}:${name}`) ?? 'null') as T | null;
    return value ?? fallback;
  } catch {
    return fallback;
  }
}

function save(name: string, value: unknown): void {
  if (value === null) localStorage.removeItem(`${prefix}:${name}`);
  else localStorage.setItem(`${prefix}:${name}`, JSON.stringify(value));
}

export const loadDemo = (): DemoSession | null => load<DemoSession | null>('demo', null);
export const saveDemo = (session: DemoSession | null): void => save('demo', session);

/** Secret keys of test accounts made on the "Your agreement" page. */
export const loadKeys = (): string[] => load<string[]>('keys', []);
export const saveKeys = (keys: string[]): void => save('keys', keys);

export const loadAgreements = (): string[] => load<string[]>('agreements', []);
export function rememberAgreement(id: string): void {
  save('agreements', [id, ...loadAgreements().filter((known) => known !== id)].slice(0, 12));
}
