// One agreement: the two founders, the price, and whatever each of them can do now.
import { useEffect, useState, type ReactNode } from 'react';
import type { Signer } from '../chain/signer.ts';
import type { Sent } from '../chain/client.ts';
import { clause, deployment } from '../config.ts';
import { useAction, useBoard, useNow, type Board as Data, type Holdings } from '../hooks.ts';
import {
  Status,
  answererOf,
  clockState,
  countdown,
  duration,
  escrowedShares,
  formatAmount,
  isDemoWindow,
  isSale,
  lockedCash,
  money,
  otherFounder,
  outcomeFor,
  owedTo,
  parseAmount,
  quote,
  stakeOf,
  type Agreement,
} from '../model.ts';
import { AddressLink, Busy, Failure, TxLink } from './ui.tsx';

export interface Step {
  label: string;
  hash: string;
  /** Where it landed, when known: the list is shown in this order. */
  ledger?: number;
}

interface Props {
  id: string;
  /** What to call each address. */
  names: Record<string, string>;
  /** Accounts this page can sign for, by address. */
  signers: Record<string, Signer>;
  /** An account that can put money behind the answering founder. */
  backer: string | null;
  /** Transactions this browser already knows about. */
  known: Step[];
  /** Shown above the board once it has loaded, with whether everything has settled. */
  children?: ReactNode;
}

/** Amounts of this agreement's two tokens, in words. */
function units(agreement: Agreement) {
  const testDollars = agreement.cashToken === deployment.cash.contract;
  return {
    shares: (raw: bigint) => formatAmount(raw, agreement.shareUnit),
    cash: (raw: bigint) => (testDollars ? money(raw) : `${formatAmount(raw)} units`),
  };
}

export function Board({ id, names, signers, backer, known, children }: Props) {
  const { data, error: readError, refresh } = useBoard(id, backer);
  const now = useNow();
  const { busy, error, run } = useAction();
  const [sent, setSent] = useState<Step[]>([]);
  const history = useHistory(id, data?.snapshot.agreement, [...known, ...sent]);

  if (!data) {
    return (
      <>
        <Busy label="Reading the agreement from the network…" />
        <Failure message={readError} />
      </>
    );
  }
  const { agreement } = data.snapshot;
  const name = (address: string) => names[address] ?? 'Founder';
  const say = units(agreement);

  /** Sends one transaction, keeps its link, and reads the agreement again. */
  const act = (label: string, step: string, send: () => Promise<Sent>) =>
    run(label, async () => {
      try {
        const { hash, ledger } = await send();
        setSent((before) => [...before, { label: step, hash, ledger }]);
      } finally {
        await refresh();
      }
    });

  const shared = { agreement, data, now, signers, act, busy: busy !== null, name, say };

  return (
    <section className="board" data-status={agreement.status}>
      {children}
      <Banner {...shared} history={history} />
      <div className="founders">
        {[agreement.founderA, agreement.founderB].map((founder) => (
          <FounderCard key={founder} {...shared} id={id} founder={founder} />
        ))}
      </div>
      <Backing {...shared} id={id} backer={backer} />
      <Busy label={busy} />
      <Failure message={error} />
      <History steps={history} />
    </section>
  );
}

interface Shared {
  agreement: Agreement;
  data: Data;
  now: number;
  signers: Record<string, Signer>;
  act: (label: string, step: string, send: () => Promise<Sent>) => void;
  busy: boolean;
  name: (address: string) => string;
  say: ReturnType<typeof units>;
}

/** Where the agreement stands, in one sentence and a clock. */
function Banner({ agreement, now, name, say, history }: Shared & { history: Step[] }) {
  const { status, offeror, price, deadline } = agreement;
  const answerer = answererOf(agreement);
  const settled = history.find((step) => step.ledger === agreement.closedLedger);
  const link = settled ? (
    <p className="tx">
      <TxLink hash={settled.hash}>See the one transaction that moved everything</TxLink>
    </p>
  ) : null;

  if (status === Status.Proposed) {
    return (
      <div className="banner">
        <h2>Waiting for {name(agreement.founderB)} to sign</h2>
        <p>
          {name(agreement.founderA)} has deposited {say.shares(agreement.sharesA)} shares. Once{' '}
          {name(agreement.founderB)} deposits {say.shares(agreement.sharesB)}, neither can leave
          alone. Either of them will then have {duration(agreement.answerWindow)} to answer a price.
        </p>
      </div>
    );
  }
  if (status === Status.Active) {
    return (
      <div className="banner">
        <h2>Both sets of shares are locked in</h2>
        <p>
          Either founder may name a price per share. The other then has{' '}
          {duration(agreement.answerWindow)} to buy or sell at it. There is one price per agreement,
          and it cannot be taken back.
        </p>
      </div>
    );
  }
  if (status === Status.Offered && offeror && answerer) {
    const left = deadline - now;
    const clock = clockState(deadline, now);
    const { lock } = quote(agreement, offeror, price);
    return (
      <div className="banner offer">
        <h2>
          {name(offeror)}’s price: <strong>{say.cash(price)} a share</strong>, {say.cash(lock)}{' '}
          locked
        </h2>
        {clock === 'passed' ? (
          <p>
            The deadline passed with no answer, so {name(answerer)}’s silence counts as Sell.
            Nothing happens on its own: someone has to submit it, and anyone may.
          </p>
        ) : (
          <p>
            {name(answerer)} must buy or sell by{' '}
            <time dateTime={new Date(deadline * 1000).toISOString()}>
              {new Date(deadline * 1000).toLocaleString()}
            </time>
            . No answer counts as Sell.
          </p>
        )}
        <p className={`clock ${clock}`} aria-live="off">
          {clock === 'passed' ? 'Deadline passed' : `${countdown(left)} left`}
          {isDemoWindow(agreement.answerWindow) && (
            <span className="demo-tag">
              Demo deadline ({duration(agreement.answerWindow)}). A real agreement gives weeks.
            </span>
          )}
        </p>
      </div>
    );
  }
  if (status === Status.Bought && answerer) {
    return (
      <div className="banner done">
        <h2>{name(answerer)} bought</h2>
        <p>
          In one transaction every share went to {name(answerer)} and the money went to{' '}
          {name(offeror!)}.
        </p>
        {link}
      </div>
    );
  }
  if (isSale(status) && answerer) {
    return (
      <div className="banner done">
        <h2>
          {status === Status.Sold
            ? `${name(answerer)} sold`
            : 'No answer by the deadline: it counted as Sell'}
        </h2>
        <p>
          In one transaction every share went to {name(offeror!)} and the locked money went to{' '}
          {name(answerer)}.
        </p>
        {link}
      </div>
    );
  }
  return (
    <div className="banner done">
      <h2>{status === Status.Cancelled ? 'Cancelled before signing' : 'Unwound by both'}</h2>
      <p>Every share went back to the founder who deposited it.</p>
      {link}
    </div>
  );
}

function FounderCard(props: Shared & { id: string; founder: string }) {
  const { agreement, data, name, say, signers, founder, act, busy } = props;
  const signer = signers[founder];
  const holding: Holdings = data.holdings[founder] ?? { shares: null, cash: null };
  const escrowed = escrowedShares(agreement, founder);
  const locked = lockedCash(agreement, founder);
  const owed = owedTo(agreement, founder);
  const total = (holding.shares ?? 0n) + escrowed + owed.shares;
  const outcome = outcomeFor(agreement, founder, say.shares, say.cash);
  const id = BigInt(props.id);

  return (
    <article className="card founder" aria-label={name(founder)}>
      <header>
        <h3>{name(founder)}</h3>
        <AddressLink address={founder} />
        {agreement.offeror === founder && <span className="badge">named the price</span>}
      </header>
      <dl>
        <div>
          <dt>Shares held</dt>
          <dd data-testid="shares">{say.shares(total)}</dd>
          <small>{escrowed > 0n ? `${say.shares(escrowed)} in the contract` : ' '}</small>
        </div>
        <div>
          <dt>Cash</dt>
          <dd data-testid="cash">{holding.cash === null ? 'none' : say.cash(holding.cash)}</dd>
          <small>
            {locked > 0n
              ? `${say.cash(locked)} more locked in the contract`
              : holding.cash === null
                ? 'no trustline yet'
                : ' '}
          </small>
        </div>
      </dl>
      {outcome && <p className="outcome">{outcome}</p>}
      {(owed.shares > 0n || owed.cash > 0n) && (
        <div className="owed">
          <p>
            The contract is holding {owed.cash > 0n && say.cash(owed.cash)}
            {owed.shares > 0n && `${say.shares(owed.shares)} shares`} for {name(founder)}, because
            the account could not receive it.
          </p>
          {Object.values(signers)[0] && (
            <button
              disabled={busy}
              onClick={() =>
                act('Collecting…', `${name(founder)} collected what was held`, () =>
                  clause.claim(signer ?? Object.values(signers)[0]!, id, founder),
                )
              }
            >
              Collect
            </button>
          )}
        </div>
      )}
      <Actions {...props} />
    </article>
  );
}

/** What this founder can do now, if this page can sign for them. */
function Actions(props: Shared & { id: string; founder: string }) {
  const { agreement, data, now, name, say, signers, founder, act, busy } = props;
  const signer = signers[founder];
  const who = name(founder);
  const id = BigInt(props.id);
  const { status } = agreement;
  if (!signer) return null;

  if (status === Status.Proposed) {
    return founder === agreement.founderB ? (
      <div className="actions">
        <button
          className="primary"
          disabled={busy}
          onClick={() => act('Signing…', STEP_NAMES.signed, () => clause.sign(signer, id))}
        >
          Sign and deposit {say.shares(agreement.sharesB)} shares
        </button>
      </div>
    ) : (
      <div className="actions">
        <button
          disabled={busy}
          onClick={() => act('Cancelling…', STEP_NAMES.closed, () => clause.cancel(signer, id))}
        >
          Cancel and take my shares back
        </button>
      </div>
    );
  }

  if (status === Status.Active) {
    const agreed = founder === agreement.founderA ? agreement.unwindA : agreement.unwindB;
    const otherAgreed = founder === agreement.founderA ? agreement.unwindB : agreement.unwindA;
    return (
      <div className="actions">
        <NamePrice {...props} signer={signer} />
        {otherAgreed && (
          <p>
            {name(otherFounder(agreement, founder))} wants to call it off. Agreeing returns both
            stakes.
          </p>
        )}
        <button
          className="quiet"
          disabled={busy}
          onClick={() =>
            act(
              'Recording your answer…',
              agreed ? 'Consent taken back' : `${who} agreed to unwind`,
              () => clause.consentUnwind(signer, id, !agreed),
            )
          }
        >
          {agreed ? 'Take back my consent to unwind' : 'Agree to unwind: shares go back'}
        </button>
      </div>
    );
  }

  const { offeror, price, deadline, backed } = agreement;
  if (status !== Status.Offered || !offeror) return null;
  const clock = clockState(deadline, now);
  if (clock === 'passed') {
    return (
      <div className="actions">
        <button
          className="primary"
          disabled={busy}
          onClick={() =>
            act('Submitting the sale…', STEP_NAMES.closed, () => clause.settle(signer, id))
          }
        >
          Submit the sale
        </button>
      </div>
    );
  }
  if (founder === offeror) {
    return <p className="waiting">Waiting for {name(otherFounder(agreement, founder))}.</p>;
  }

  const { lock, buy } = quote(agreement, offeror, price);
  const pay = buy > backed ? buy - backed : 0n;
  const cash = data.holdings[founder]?.cash ?? 0n;
  const short = cash < pay;
  return (
    <div className="actions">
      <div className="two-buttons">
        <button
          className="buy"
          disabled={busy || short || clock !== 'open'}
          onClick={() => act('Buying…', STEP_NAMES.closed, () => clause.buy(signer, id, pay))}
        >
          <strong>Buy</strong>
          <span>
            pay {say.cash(pay)} for {say.shares(stakeOf(agreement, offeror))} shares
          </span>
        </button>
        <button
          className="sell"
          disabled={busy || clock !== 'open'}
          onClick={() => act('Selling…', STEP_NAMES.closed, () => clause.sell(signer, id))}
        >
          <strong>Sell</strong>
          <span>
            get {say.cash(lock)} for {say.shares(stakeOf(agreement, founder))} shares
          </span>
        </button>
      </div>
      {short && (
        <p className="note">
          Buying takes {say.cash(pay)} and {who} has {say.cash(cash)}. Another account can put up
          the difference before the deadline.
        </p>
      )}
      {clock === 'closing' && (
        <p className="note">Too close to the deadline for an answer to arrive in time.</p>
      )}
    </div>
  );
}

function NamePrice(props: Shared & { id: string; founder: string; signer: Signer }) {
  const { agreement, data, name, say, founder, signer, act, busy } = props;
  const [text, setText] = useState('1.00');
  const price = parseAmount(text);
  const cash = data.holdings[founder]?.cash ?? 0n;
  const costs = price ? quote(agreement, founder, price) : null;
  const other = name(otherFounder(agreement, founder));
  return (
    <form
      className="name-price"
      onSubmit={(event) => {
        event.preventDefault();
        if (price) {
          act('Naming the price and locking the cash…', STEP_NAMES.offered, () =>
            clause.offer(signer, BigInt(props.id), price),
          );
        }
      }}
    >
      <label>
        Price per share
        <input
          inputMode="decimal"
          value={text}
          onChange={(event) => setText(event.target.value)}
          aria-label={`${name(founder)}’s price per share`}
        />
      </label>
      {costs ? (
        <p className="note">
          Locks {say.cash(costs.lock)}. {other} can sell to you for that, or buy your shares for{' '}
          {say.cash(costs.buy)}.
          {cash < costs.lock && ` ${name(founder)} only has ${say.cash(cash)}.`}
        </p>
      ) : (
        <p className="note">Enter a price above zero, with up to seven decimals.</p>
      )}
      <button className="primary" disabled={busy || !costs || cash < costs.lock}>
        Name this price
      </button>
    </form>
  );
}

/** Money from another account, towards the answering founder buying. */
function Backing(props: Shared & { id: string; backer: string | null }) {
  const { agreement, data, now, name, say, signers, backer, act, busy } = props;
  const [text, setText] = useState('');
  const { status, offeror, price, deadline, backed } = agreement;
  if (!offeror) return null;
  const answerer = otherFounder(agreement, offeror);
  const { buy } = quote(agreement, offeror, price);
  const signer = backer ? signers[backer] : undefined;
  const id = BigInt(props.id);
  const open = status === Status.Offered && clockState(deadline, now) === 'open';

  if (isSale(status)) {
    if (!backer || data.backing === 0n) return null;
    const anyone = signer ?? Object.values(signers)[0];
    return (
      <div className="card backing">
        <p>
          {name(backer)} backed {name(answerer)} with {say.cash(data.backing)}, which was not used.
        </p>
        {anyone && (
          <button
            disabled={busy}
            onClick={() =>
              act('Returning the backing…', `${name(backer)} got the backing back`, () =>
                clause.withdraw(anyone, id, backer),
              )
            }
          >
            Return {say.cash(data.backing)} to {name(backer)}
          </button>
        )}
      </div>
    );
  }
  if (status !== Status.Offered) {
    return backed > 0n ? (
      <div className="card backing">
        <p>Backing of {say.cash(backed)} paid towards the purchase.</p>
      </div>
    ) : null;
  }

  const remaining = buy - backed;
  const answererCash = data.holdings[answerer]?.cash ?? 0n;
  const shortfall = remaining > answererCash ? remaining - answererCash : 0n;
  const backerCash = backer ? (data.holdings[backer]?.cash ?? 0n) : 0n;
  const demoAmount = shortfall > 0n ? shortfall : 0n;
  const typed = parseAmount(text);
  const known = backer !== null && backer !== answerer && backer !== offeror;

  const form = (
    <>
      <p>
        Anyone may put up money so that {name(answerer)} can choose Buy. It stays committed until
        they answer: it pays towards a purchase, and otherwise it goes back.{' '}
        {backed > 0n && (
          <strong>
            {say.cash(backed)} of {say.cash(buy)} is backed.
          </strong>
        )}
        {backed > 0n && shortfall === 0n && ` ${name(answerer)} can now afford to buy.`}
      </p>
      {open && known && signer && remaining > 0n && (shortfall > 0n || backed === 0n) && (
        <div className="row">
          {demoAmount > 0n && demoAmount <= backerCash ? (
            <button
              disabled={busy}
              onClick={() =>
                act('Backing…', `${name(backer)} backed ${name(answerer)}`, () =>
                  clause.back(signer, id, demoAmount),
                )
              }
            >
              {name(backer)} backs {name(answerer)} with {say.cash(demoAmount)}
            </button>
          ) : (
            <form
              className="row"
              onSubmit={(event) => {
                event.preventDefault();
                if (typed) {
                  act('Backing…', `${name(backer)} backed ${name(answerer)}`, () =>
                    clause.back(signer, id, typed),
                  );
                }
              }}
            >
              <input
                inputMode="decimal"
                placeholder="amount"
                value={text}
                onChange={(event) => setText(event.target.value)}
                aria-label="Backing amount"
              />
              <button disabled={busy || !typed || typed > remaining || typed > backerCash}>
                Back with {say.cash(typed ?? 0n)}
              </button>
              <small>
                {name(backer)} has {say.cash(backerCash)};{' '}
                {shortfall > 0n
                  ? `${say.cash(shortfall)} more is needed`
                  : `${name(answerer)} already has enough to buy`}
                .
              </small>
            </form>
          )}
        </div>
      )}
    </>
  );
  // It matters when the buyer is short. Otherwise it waits, folded, for whoever wants it.
  return shortfall > 0n || backed > 0n ? (
    <div className="card backing">
      <h4>Backing the buyer</h4>
      {form}
    </div>
  ) : (
    <details className="card backing">
      <summary>Another account can put money behind {name(answerer)} buying</summary>
      {form}
    </details>
  );
}

export const STEP_NAMES = {
  created: 'Terms proposed, first shares deposited',
  signed: 'Signed, second shares deposited',
  offered: 'Price named, cash locked',
  closed: 'Settled',
} as const;

/**
 * The transactions behind each step. Ones sent from this browser are already known; the rest are
 * looked up from the ledger number the contract recorded.
 */
function useHistory(id: string, agreement: Agreement | undefined, known: Step[]): Step[] {
  const [found, setFound] = useState<Record<string, string>>({});
  const ledgers: Record<string, number> = agreement
    ? {
        [STEP_NAMES.created]: agreement.createdLedger,
        [STEP_NAMES.signed]: agreement.signedLedger,
        [STEP_NAMES.offered]: agreement.offeredLedger,
        [STEP_NAMES.closed]: agreement.closedLedger,
      }
    : {};
  const wanted = Object.entries(ledgers)
    .filter(([label, ledger]) => ledger > 0 && !known.some((step) => step.label === label))
    .map(([, ledger]) => ledger)
    .join();

  useEffect(() => {
    if (!wanted) return;
    let stopped = false;
    void Promise.all(
      wanted.split(',').map(async (ledger) => {
        const hash = await clause.transactionAt(BigInt(id), Number(ledger));
        return hash ? ([`${id}:${ledger}`, hash] as const) : null;
      }),
    ).then((entries) => {
      const hits = entries.filter((entry) => entry !== null);
      if (!stopped && hits.length) {
        setFound((before) => ({ ...before, ...Object.fromEntries(hits) }));
      }
    });
    return () => {
      stopped = true;
    };
  }, [id, wanted]);

  const looked = Object.entries(ledgers).flatMap(([label, ledger]) => {
    const hash = found[`${id}:${ledger}`];
    return hash && !known.some((step) => step.hash === hash) ? [{ label, hash, ledger }] : [];
  });
  const placed = known.map((step) => ({
    ...step,
    ledger: step.ledger ?? ledgers[step.label] ?? 0,
  }));
  return [...looked, ...placed]
    .filter((step, index, all) => all.findIndex((s) => s.hash === step.hash) === index)
    .sort((a, b) => a.ledger - b.ledger);
}

function History({ steps }: { steps: Step[] }) {
  if (!steps.length) return null;
  return (
    <details className="history" open>
      <summary>Transactions on testnet</summary>
      <ol>
        {steps.map((step) => (
          <li key={step.hash}>
            {step.label}: <TxLink hash={step.hash} />
          </li>
        ))}
      </ol>
    </details>
  );
}
