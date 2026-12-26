/** The contract's error numbers, as sentences. Ours start at 101; the token's are below 100. */
export const CLAUSE_ERRORS: Record<number, string> = {
  101: 'That agreement id is taken. Try again.',
  102: 'There is no agreement with this id.',
  103: 'The two founders must be two different accounts.',
  104: 'Shares and cash must be two different tokens.',
  105: 'Each founder needs a stake above zero.',
  106: 'The answer window must be between 1 minute and 90 days.',
  107: 'The price must be above zero, and not absurdly large.',
  108: 'That no longer fits where the agreement is now. Check the page and try again.',
  109: 'Only the two founders can do that.',
  110: 'The deadline passed before this reached the ledger. It now counts as Sell.',
  111: 'The deadline has not passed yet on the network’s clock.',
  112: 'Backing must be above zero and no more than what buying still costs.',
  113: 'Not enough to buy: own money plus backing is below the price.',
  114: 'There is nothing to collect.',
};

export const NOT_PASSED = 111;

export class ChainError extends Error {
  /** The contract's own error number, when it was a contract that said no. */
  readonly code: number | null;

  constructor(message: string, code: number | null = null) {
    super(message);
    this.name = 'ChainError';
    this.code = code;
  }
}

/** The RPC client throws both errors and the server's bare `{ code, message }`. */
export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : String(error);
}

const BUSY =
  /retry later|queue full|too many requests|rate limit|status code (429|502|503|504)|network error|failed to fetch|fetch failed|timeout|ECONNRESET|socket hang up/i;

/** A reply that says nothing about the request itself, only that now was a bad moment. */
export function isBusy(error: unknown): boolean {
  const message = messageOf(error);
  // A contract's refusal comes with a long log that could mention anything.
  return !message.includes('HostError') && BUSY.test(message);
}

/** Asks again, a little later each time, while the server is only busy. */
export async function patiently<T>(request: () => Promise<T>, pause = 1000): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      if (attempt >= 6 || !isBusy(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, pause * attempt));
    }
  }
}

/** Turns a failed simulation into something a founder can read. */
export function explain(raw: string): ChainError {
  const found = /Error\(Contract, #(\d+)\)/.exec(raw);
  const code = found ? Number(found[1]) : null;
  const ours = code === null ? undefined : CLAUSE_ERRORS[code];
  if (ours) return new ChainError(ours, code);
  if (code === 13 || /trustline (entry )?is missing|trustline missing/i.test(raw)) {
    return new ChainError('This account has no trustline for that token yet.', code);
  }
  if (code === 10 || /balance is not sufficient/i.test(raw)) {
    return new ChainError('The account does not hold enough of that token.', code);
  }
  const firstLine = raw.split('\n')[0] ?? raw;
  return new ChainError(`The network refused it: ${firstLine}`, code);
}
