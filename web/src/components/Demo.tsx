// Two founders and a price already named, so that the two buttons can be tried at once, and again.
import { useMemo, useState } from 'react';
import { keySigner } from '../chain/signer.ts';
import { DEFAULT_CONFIG, STEPS, demoAmounts, setUp, type DemoConfig, type Step } from '../demo.ts';
import { useAction } from '../hooks.ts';
import { formatAmount, money, parseAmount } from '../model.ts';
import { loadDemo, saveDemo, type DemoSession } from '../session.ts';
import { Board, STEP_NAMES, type Step as Known } from './Board.tsx';
import { Failure, TxLink } from './ui.tsx';

const WINDOWS = [
  { seconds: 300, label: '5 minutes' },
  { seconds: 60, label: '1 minute, to watch silence count as Sell' },
];

export function Demo() {
  const [session, setSession] = useState<DemoSession | null>(loadDemo);
  const [config, setConfig] = useState<DemoConfig>(session?.config ?? DEFAULT_CONFIG);
  const [progress, setProgress] = useState<Partial<Record<Step, string | null>> | null>(null);
  const { busy, error, run } = useAction();

  const start = (chosen: DemoConfig) =>
    run('Setting up', async () => {
      saveDemo(null);
      setSession(null);
      setProgress({});
      const fresh = await setUp(chosen, (step, hash) =>
        setProgress((before) => ({ ...before, [step]: hash })),
      );
      saveDemo(fresh);
      setSession(fresh);
      setProgress(null);
    });

  if (session) {
    return (
      <Replay
        key={session.id}
        session={session}
        onReset={() => void start(session.config)}
        onChange={() => {
          saveDemo(null);
          setSession(null);
        }}
      />
    );
  }

  if (progress) {
    const current = STEPS.find((step) => !(step in progress));
    return (
      <section className="card setup">
        <h2>Setting up the founders on testnet</h2>
        <p>Five steps, about half a minute. Every account is new and holds only test tokens.</p>
        <ol className="steps">
          {STEPS.map((step) => {
            const done = step in progress;
            const state = done ? 'done' : step === current && busy ? 'now' : 'later';
            const hash = progress[step];
            return (
              <li key={step} className={state}>
                {state === 'now' && <span className="spinner" aria-hidden="true" />}
                {step} {hash && <TxLink hash={hash} />}
              </li>
            );
          })}
        </ol>
        <Failure message={error} />
        {error && (
          <div className="row">
            <button className="primary" onClick={() => void start(config)}>
              Try again
            </button>
            <button onClick={() => setProgress(null)}>Change the set-up</button>
          </div>
        )}
      </section>
    );
  }

  return <SetUp config={config} onChange={setConfig} onStart={() => void start(config)} />;
}

function SetUp(props: {
  config: DemoConfig;
  onChange: (config: DemoConfig) => void;
  onStart: () => void;
}) {
  const { config, onChange, onStart } = props;
  const [price, setPrice] = useState(() => formatAmount(BigInt(config.price)).replaceAll(',', ''));
  const parsed = parseAmount(price);
  const amounts = useMemo(() => demoAmounts(config), [config]);
  const tooDear = parsed !== null && parsed > 100n * 10_000_000n;

  return (
    <section className="card setup">
      <h2>Asha and Ben own a studio and no longer agree</h2>
      <p>
        Asha names a price per share and locks the money to buy Ben out. Ben then has two buttons:
        sell at that price, or buy Asha out at the same price. Either way the shares and the money
        move in one transaction, and saying nothing counts as Sell.
      </p>
      <fieldset>
        <legend>Stakes (Asha / Ben)</legend>
        {(['500/500', '600/400'] as const).map((split) => (
          <label key={split}>
            <input
              type="radio"
              name="split"
              checked={config.split === split}
              onChange={() => onChange({ ...config, split })}
            />
            {split.replace('/', ' / ')} shares
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>Ben’s cash</legend>
        <label>
          <input
            type="radio"
            name="cash"
            checked={config.benCanPay}
            onChange={() => onChange({ ...config, benCanPay: true })}
          />
          Ben can afford to buy
        </label>
        <label>
          <input
            type="radio"
            name="cash"
            checked={!config.benCanPay}
            onChange={() => onChange({ ...config, benCanPay: false })}
          />
          Ben is short, and a third account can back them
        </label>
      </fieldset>
      <fieldset>
        <legend>Demo deadline (a real agreement gives weeks)</legend>
        {WINDOWS.map((window) => (
          <label key={window.seconds}>
            <input
              type="radio"
              name="window"
              checked={config.window === window.seconds}
              onChange={() => onChange({ ...config, window: window.seconds })}
            />
            {window.label}
          </label>
        ))}
      </fieldset>
      <label className="price">
        Asha’s price per share (test dollars, up to 100)
        <input
          inputMode="decimal"
          value={price}
          onChange={(event) => {
            setPrice(event.target.value);
            const next = parseAmount(event.target.value);
            if (next && next <= 100n * 10_000_000n) onChange({ ...config, price: String(next) });
          }}
        />
      </label>
      {(!parsed || tooDear) && <p className="failure">Enter a price above 0 and up to 100.</p>}
      <p className="note">
        Asha will lock {money(amounts.ashaCash)}. Ben gets {money(amounts.benCash)}; buying would
        cost {money(demoAmounts(config).chenCash)}.
      </p>
      <button className="primary big" onClick={onStart} disabled={!parsed || tooDear}>
        Start the demo
      </button>
    </section>
  );
}

function Replay(props: { session: DemoSession; onReset: () => void; onChange: () => void }) {
  const { session } = props;
  const cast = useMemo(() => {
    const [asha, ben, chen] = [session.asha, session.ben, session.chen].map(keySigner) as [
      ReturnType<typeof keySigner>,
      ReturnType<typeof keySigner>,
      ReturnType<typeof keySigner>,
    ];
    return {
      names: { [asha.publicKey]: 'Asha', [ben.publicKey]: 'Ben', [chen.publicKey]: 'Chen' },
      signers: { [asha.publicKey]: asha, [ben.publicKey]: ben, [chen.publicKey]: chen },
      backer: chen.publicKey,
    };
  }, [session]);

  const known: Known[] = [
    { label: STEP_NAMES.created, hash: session.txs[STEPS[2]]! },
    { label: STEP_NAMES.signed, hash: session.txs[STEPS[3]]! },
    { label: STEP_NAMES.offered, hash: session.txs[STEPS[4]]! },
  ];

  return (
    <Board id={session.id} {...cast} known={known}>
      <div className="toolbar">
        <p>
          You are holding both founders’ test keys. Press <strong>Buy</strong> or{' '}
          <strong>Sell</strong> on Ben’s card, then Reset and try the other.
        </p>
        <div className="row">
          <button className="reset" onClick={props.onReset}>
            Reset and replay
          </button>
          <button className="quiet" onClick={props.onChange}>
            Change the set-up
          </button>
        </div>
      </div>
    </Board>
  );
}
