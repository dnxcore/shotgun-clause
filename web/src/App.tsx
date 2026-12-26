import { useEffect, useState } from 'react';
import { Demo } from './components/Demo.tsx';
import { Mine } from './components/Mine.tsx';
import { AddressLink } from './components/ui.tsx';
import { deployment } from './config.ts';

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const changed = () => setHash(location.hash);
    addEventListener('hashchange', changed);
    return () => removeEventListener('hashchange', changed);
  }, []);
  return hash;
}

export function App() {
  const hash = useHash();
  const mine = hash.startsWith('#/mine') || hash.startsWith('#/a/');
  const id = /^#\/a\/(\d+)/.exec(hash)?.[1] ?? null;
  return (
    <>
      <header className="top">
        <div>
          <h1>Shotgun Clause</h1>
          <p>One founder names a price. The other sells at it, or buys at it.</p>
        </div>
        <nav>
          <a href="#/" aria-current={mine ? undefined : 'page'}>
            Demo
          </a>
          <a href="#/mine" aria-current={mine ? 'page' : undefined}>
            Your agreement
          </a>
          <span className="chip">
            {deployment.network === 'testnet' ? 'Stellar testnet' : 'Local network'}
          </span>
        </nav>
      </header>
      <main>{mine ? <Mine id={id} /> : <Demo />}</main>
      <footer>
        <p>
          Test tokens only. This moves tokens held by a contract, not registered company shares, and
          a clause like this favours the founder who has cash. Contract{' '}
          <AddressLink address={deployment.contract} />.
        </p>
      </footer>
    </>
  );
}
