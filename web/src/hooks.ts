import { useCallback, useEffect, useRef, useState } from 'react';
import { balanceOf } from './chain/clause.ts';
import { chain, clause } from './config.ts';
import { isClosed, type Snapshot } from './model.ts';

export interface Holdings {
  /** Null means no trustline: the account cannot hold the token yet. */
  shares: bigint | null;
  cash: bigint | null;
}

export interface Board {
  snapshot: Snapshot;
  holdings: Record<string, Holdings>;
  /** What the backer has put up, when there is one. */
  backing: bigint;
}

/** The agreement and the balances around it, read again every few seconds. */
export function useBoard(id: string, backer: string | null) {
  const [state, setState] = useState<{ key: string; data?: Board; error?: string }>({ key: id });
  const [tick, setTick] = useState(0);
  const waiting = useRef<(() => void)[]>([]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const run = async () => {
      try {
        const snapshot = await clause.read(BigInt(id));
        const { agreement } = snapshot;
        const who = [agreement.founderA, agreement.founderB, ...(backer ? [backer] : [])];
        const [entries, backing] = await Promise.all([
          Promise.all(
            who.map(async (address) => {
              const [shares, cash] = await Promise.all([
                balanceOf(chain, agreement.shareToken, address),
                balanceOf(chain, agreement.cashToken, address),
              ]);
              return [address, { shares, cash }] as const;
            }),
          ),
          backer ? clause.backing(BigInt(id), backer) : Promise.resolve(0n),
        ]);
        if (!stopped) {
          setState({
            key: id,
            data: { snapshot, holdings: Object.fromEntries(entries), backing },
          });
          for (const resolve of waiting.current.splice(0)) resolve();
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!stopped) setState((old) => ({ ...old, key: id, error: message }));
      }
      const done = state.data && isClosed(state.data.snapshot.agreement.status);
      if (!stopped) timer = setTimeout(run, done ? 8000 : 3000);
    };
    void run();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // `state` only sets the pace; reading it here must not restart the loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, backer, tick]);

  /** Reads again now, and resolves once the page shows what was read. */
  const refresh = useCallback(
    () =>
      new Promise<void>((resolve) => {
        waiting.current.push(resolve);
        setTick((n) => n + 1);
      }),
    [],
  );
  // Never show one agreement's figures under another's id.
  const current = state.key === id ? state : { key: id, data: undefined, error: undefined };
  return { data: current.data, error: current.error, refresh };
}

/** The network's clock, in seconds, ticking once a second. */
export function useNow(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const offset = useRef(0);
  useEffect(() => {
    // Correct a wrong computer clock. A ledger closes every few seconds, so ignore less.
    chain.server
      .getLatestLedger()
      .then((ledger) => {
        const difference = Number(ledger.closeTime) - Date.now() / 1000;
        if (Math.abs(difference) > 15) offset.current = difference;
      })
      .catch(() => {});
    const timer = setInterval(() => setNow(Math.floor(Date.now() / 1000 + offset.current)), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** One action at a time, with its name while it runs and its error if it fails. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const run = useCallback(async (label: string, action: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(label);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      running.current = false;
      setBusy(null);
    }
  }, []);
  return { busy, error, run };
}
