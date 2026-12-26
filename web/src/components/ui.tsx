import type { ReactNode } from 'react';
import { explorer } from '../config.ts';
import { short } from '../model.ts';

export function TxLink({ hash, children }: { hash: string; children?: ReactNode }) {
  const url = explorer('tx', hash);
  const label = children ?? `${hash.slice(0, 8)}…`;
  return url ? (
    <a href={url} target="_blank" rel="noreferrer" data-tx={hash}>
      {label} ↗
    </a>
  ) : (
    <code data-tx={hash}>{label}</code>
  );
}

export function AddressLink({ address }: { address: string }) {
  const url = explorer(address.startsWith('C') ? 'contract' : 'account', address);
  return url ? (
    <a className="address" href={url} target="_blank" rel="noreferrer" title={address}>
      {short(address)}
    </a>
  ) : (
    <code title={address}>{short(address)}</code>
  );
}

export function Failure({ message }: { message: string | null | undefined }) {
  return message ? (
    <p className="failure" role="alert">
      {message}
    </p>
  ) : null;
}

export function Busy({ label }: { label: string | null }) {
  return label ? (
    <p className="busy" role="status">
      <span className="spinner" aria-hidden="true" /> {label}
    </p>
  ) : null;
}
