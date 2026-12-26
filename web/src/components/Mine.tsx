// A founder's own way in: a key or a wallet, a new agreement, and any agreement by its link.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { balanceOf, newId } from '../chain/clause.ts';
import { getTestTokens, MOST } from '../chain/market.ts';
import { keySigner, type Signer } from '../chain/signer.ts';
import { chain, clause, deployment } from '../config.ts';
import { useAction } from '../hooks.ts';
import { UNIT, formatAmount, money, parseAmount, short } from '../model.ts';
import { loadAgreements, loadKeys, rememberAgreement, saveKeys } from '../session.ts';
import { connectFreighter } from '../wallet.ts';
import { Board } from './Board.tsx';
import { AddressLink, Busy, Failure, TxLink } from './ui.tsx';

interface Account {
  label: string;
  signer: Signer;
  secret?: string;
}

/** The test keys in this browser, plus a wallet if one is connected. */
function useAccounts() {
  const [keys, setKeys] = useState<string[]>(loadKeys);
  const [wallet, setWallet] = useState<Signer | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);

  const accounts: Account[] = useMemo(
    () => [
      ...keys.map((secret, index) => ({
        label: `Test key ${index + 1}`,
        signer: keySigner(secret),
        secret,
      })),
      ...(wallet ? [{ label: 'Freighter', signer: wallet }] : []),
    ],
    [keys, wallet],
  );
  const active = accounts.find((a) => a.signer.publicKey === chosen) ?? accounts.at(-1) ?? null;

  const add = useCallback(async () => {
    const pair = Keypair.random();
    await chain.fund(pair.publicKey());
    setKeys((before) => {
      const next = [...before, pair.secret()];
      saveKeys(next);
      return next;
    });
    setChosen(pair.publicKey());
  }, []);

  const connect = useCallback(async () => {
    const signer = await connectFreighter();
    // Funding fails harmlessly for an account that already has money.
    await chain.fund(signer.publicKey);
    setWallet(signer);
    setChosen(signer.publicKey);
  }, []);

  const forget = useCallback((secret: string) => {
    setKeys((before) => {
      const next = before.filter((key) => key !== secret);
      saveKeys(next);
      return next;
    });
  }, []);

  return { accounts, active, choose: setChosen, add, connect, forget };
}

type Accounts = ReturnType<typeof useAccounts>;

export function Mine({ id }: { id: string | null }) {
  const accounts = useAccounts();
  const signers = useMemo(
    () => Object.fromEntries(accounts.accounts.map((a) => [a.signer.publicKey, a.signer])),
    [accounts.accounts],
  );
  const names = Object.fromEntries(
    accounts.accounts.map((a) => [a.signer.publicKey, `You (${a.label})`]),
  );

  useEffect(() => {
    if (id) rememberAgreement(id);
  }, [id]);

  return (
    <>
      <Wallet accounts={accounts} />
      {id ? (
        <Shared id={id} signers={signers} names={names} active={accounts.active} />
      ) : (
        <>
          <Propose active={accounts.active} />
          <Open />
        </>
      )}
    </>
  );
}

function Wallet({ accounts }: { accounts: Accounts }) {
  const { busy, error, run } = useAction();
  const { active } = accounts;
  const [shares, setShares] = useState('500');
  const [cash, setCash] = useState('1000');
  const [held, setHeld] = useState<{ shares: bigint | null; cash: bigint | null } | null>(null);
  const [tick, setTick] = useState(0);
  const address = active?.signer.publicKey;

  useEffect(() => {
    if (!address) return;
    let stopped = false;
    const read = () =>
      Promise.all([
        balanceOf(chain, deployment.shares.contract, address),
        balanceOf(chain, deployment.cash.contract, address),
      ]).then(
        ([s, c]) => !stopped && setHeld({ shares: s, cash: c }),
        () => {},
      );
    void read();
    const timer = setInterval(read, 8000);
    return () => {
      stopped = true;
      clearInterval(timer);
      setHeld(null);
    };
  }, [address, tick]);

  const wantShares = shares.trim() === '0' ? 0n : parseAmount(shares);
  const wantCash = cash.trim() === '0' ? 0n : parseAmount(cash);
  const fine = [wantShares, wantCash].every((n) => n !== null && n <= MOST);

  return (
    <section className="card wallet">
      <h2>Your account</h2>
      <p className="note">
        Test keys live in this browser only and hold worthless testnet money. Two keys are enough to
        play both founders.
      </p>
      <div className="row">
        {accounts.accounts.length > 0 && (
          <label>
            Acting as{' '}
            <select value={address ?? ''} onChange={(event) => accounts.choose(event.target.value)}>
              {accounts.accounts.map((a) => (
                <option key={a.signer.publicKey} value={a.signer.publicKey}>
                  {a.label} · {short(a.signer.publicKey)}
                </option>
              ))}
            </select>
          </label>
        )}
        <button disabled={busy !== null} onClick={() => run('Making a test key…', accounts.add)}>
          New test key
        </button>
        <button disabled={busy !== null} onClick={() => run('Connecting…', accounts.connect)}>
          Connect Freighter
        </button>
        {active?.secret && (
          <button className="quiet" onClick={() => accounts.forget(active.secret!)}>
            Forget this key
          </button>
        )}
      </div>
      {active && (
        <>
          <p className="mono-line">
            Address <code data-testid="my-address">{active.signer.publicKey}</code>{' '}
            <button
              className="quiet"
              onClick={() => void navigator.clipboard?.writeText(active.signer.publicKey)}
            >
              Copy
            </button>
          </p>
          <p data-testid="my-holdings">
            {held === null
              ? 'Reading balances…'
              : `Holds ${held.shares === null ? 'no' : formatAmount(held.shares)} test shares and ${
                  held.cash === null ? 'no test dollars' : `${money(held.cash)} in test dollars`
                }.`}
          </p>
          <form
            className="row"
            onSubmit={(event) => {
              event.preventDefault();
              if (!fine) return;
              void run('Getting test tokens…', async () => {
                await getTestTokens(chain, deployment, [
                  { signer: active.signer, shares: wantShares!, cash: wantCash! },
                ]);
                setTick((n) => n + 1);
              });
            }}
          >
            <label>
              Shares{' '}
              <input
                inputMode="decimal"
                value={shares}
                onChange={(e) => setShares(e.target.value)}
              />
            </label>
            <label>
              Test dollars{' '}
              <input inputMode="decimal" value={cash} onChange={(e) => setCash(e.target.value)} />
            </label>
            <button disabled={busy !== null || !fine}>Get test tokens</button>
          </form>
        </>
      )}
      <Busy label={busy} />
      <Failure message={error} />
    </section>
  );
}

const WINDOWS = [
  { seconds: 30 * 86_400, label: '30 days' },
  { seconds: 14 * 86_400, label: '14 days' },
  { seconds: 7 * 86_400, label: '7 days' },
  { seconds: 300, label: '5 minutes (demo only)' },
  { seconds: 60, label: '1 minute (demo only)' },
];

function Propose({ active }: { active: Account | null }) {
  const [other, setOther] = useState('');
  const [mine, setMine] = useState('500');
  const [theirs, setTheirs] = useState('500');
  const [window, setWindow] = useState(WINDOWS[0]!.seconds);
  const [shareToken, setShareToken] = useState(deployment.shares.contract);
  const [cashToken, setCashToken] = useState(deployment.cash.contract);
  const { busy, error, run } = useAction();

  const founderB = other.trim();
  const sharesA = parseAmount(mine);
  const sharesB = parseAmount(theirs);
  const isAddress = StrKey.isValidEd25519PublicKey(founderB) || StrKey.isValidContract(founderB);
  const tokens =
    StrKey.isValidContract(shareToken.trim()) && StrKey.isValidContract(cashToken.trim());
  const ready =
    active && isAddress && founderB !== active.signer.publicKey && sharesA && sharesB && tokens;

  return (
    <section className="card">
      <h2>Propose an agreement</h2>
      <form
        className="propose"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          void run('Depositing your shares…', async () => {
            const id = newId();
            await clause.propose(active.signer, id, {
              founderB,
              shareToken: shareToken.trim(),
              cashToken: cashToken.trim(),
              sharesA,
              sharesB,
              answerWindow: window,
            });
            location.hash = `#/a/${id}`;
          });
        }}
      >
        <label>
          Your co-founder’s address
          <input
            value={other}
            onChange={(event) => setOther(event.target.value)}
            placeholder="G…"
            spellCheck={false}
          />
        </label>
        {other && !isAddress && <p className="failure">That is not a Stellar address.</p>}
        {active && founderB === active.signer.publicKey && (
          <p className="failure">
            That is the account you are acting as. Switch to the other founder’s key, or paste their
            address.
          </p>
        )}
        <div className="row">
          <label>
            Your shares
            <input inputMode="decimal" value={mine} onChange={(e) => setMine(e.target.value)} />
          </label>
          <label>
            Their shares
            <input inputMode="decimal" value={theirs} onChange={(e) => setTheirs(e.target.value)} />
          </label>
          <label>
            Time to answer a price
            <select value={window} onChange={(e) => setWindow(Number(e.target.value))}>
              {WINDOWS.map((w) => (
                <option key={w.seconds} value={w.seconds}>
                  {w.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <details>
          <summary>Tokens</summary>
          <p className="note">
            The defaults are this project’s test share and test dollar. Any Stellar asset contract
            works; both founders should check the addresses before signing.
          </p>
          <label>
            Share token contract
            <input value={shareToken} onChange={(e) => setShareToken(e.target.value)} />
          </label>
          <label>
            Cash token contract
            <input value={cashToken} onChange={(e) => setCashToken(e.target.value)} />
          </label>
        </details>
        <button className="primary" disabled={!ready || busy !== null}>
          {sharesA ? `Propose and deposit ${formatAmount(sharesA)} shares` : 'Propose'}
        </button>
        {!active && <p className="note">Make a test key or connect a wallet first.</p>}
        {active && sharesA && sharesB ? (
          <p className="note">
            You need {formatAmount(sharesA, UNIT)} shares now. Your co-founder deposits{' '}
            {formatAmount(sharesB, UNIT)} when they sign.
          </p>
        ) : null}
      </form>
      <Busy label={busy} />
      <Failure message={error} />
    </section>
  );
}

function Open() {
  const [id, setId] = useState('');
  const known = loadAgreements();
  return (
    <section className="card">
      <h2>Open an agreement</h2>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          const found = /(\d+)\s*$/.exec(id)?.[1];
          if (found) location.hash = `#/a/${found}`;
        }}
      >
        <input
          value={id}
          onChange={(event) => setId(event.target.value)}
          placeholder="Agreement id or link"
          aria-label="Agreement id or link"
        />
        <button>Open</button>
      </form>
      {known.length > 0 && (
        <ul>
          {known.map((k) => (
            <li key={k}>
              <a href={`#/a/${k}`}>Agreement {k}</a>
            </li>
          ))}
        </ul>
      )}
      <p className="note">
        Recorded runs:{' '}
        {deployment.record.map((recorded, index) => (
          <span key={recorded.id}>
            {index > 0 && ' · '}
            <a href={`#/a/${recorded.id}`}>{recorded.title.split(':')[0]}</a>
          </span>
        ))}
      </p>
    </section>
  );
}

/** An agreement by its id, seen by whoever holds whatever keys. */
function Shared(props: {
  id: string;
  signers: Record<string, Signer>;
  names: Record<string, string>;
  active: Account | null;
}) {
  const { id, signers, active } = props;
  const [parties, setParties] = useState<{ a: string; b: string } | null>(null);
  const [missing, setMissing] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    setParties(null);
    setMissing(null);
    clause.read(BigInt(id)).then(
      ({ agreement }) => !stopped && setParties({ a: agreement.founderA, b: agreement.founderB }),
      (error: unknown) =>
        !stopped && setMissing(error instanceof Error ? error.message : String(error)),
    );
    return () => {
      stopped = true;
    };
  }, [id]);

  if (missing) return <Failure message={missing} />;
  if (!parties) return <Busy label="Reading the agreement from the network…" />;

  // One of the runs made at deployment: its founders have names, and every step was kept.
  const recorded = deployment.record.find((run) => run.id === id);
  const me = active?.signer.publicKey;
  const backer = me && me !== parties.a && me !== parties.b ? me : null;
  const names = {
    [parties.a]: recorded ? 'Asha' : 'Founder A',
    [parties.b]: recorded ? 'Ben' : 'Founder B',
    ...(backer ? { [backer]: 'You' } : {}),
    ...props.names,
  };
  const link = `${location.origin}${location.pathname}#/a/${id}`;

  return (
    <Board id={id} names={names} signers={signers} backer={backer} known={[]}>
      <div className="toolbar">
        <p>
          Agreement {id} in contract <AddressLink address={deployment.contract} />. Send this link
          to your co-founder: <a href={link}>{link}</a>
        </p>
        <button className="quiet" onClick={() => void navigator.clipboard?.writeText(link)}>
          Copy link
        </button>
      </div>
      {recorded && (
        <section className="card recorded" aria-label="Recorded run">
          <h2>Recorded run</h2>
          <p>{recorded.title}</p>
          <ol>
            {recorded.steps.map((step) => (
              <li key={step.hash}>
                {step.what}: <TxLink hash={step.hash} />
              </li>
            ))}
          </ol>
        </section>
      )}
    </Board>
  );
}
