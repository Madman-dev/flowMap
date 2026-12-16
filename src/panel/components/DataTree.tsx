// A collapsible tree of captured data. Two levels are open at first. A value that looks like a
// secret arrives as Masked: it shows as dots, and its text is not in the page until "Show" is
// clicked for that one value.
import { useState, type ReactNode } from 'react';
import type { Masked } from '../mask';
import { S } from '../strings';

const OPEN_LEVELS = 2;
const MAX_ITEMS = 50;
const MAX_TEXT = 300;

function isMasked(value: unknown): value is Masked {
  return typeof value === 'object' && value !== null && (value as Masked).__masked === true;
}

function MaskedValue({ name, value }: { name: string; value: string }) {
  const [shown, setShown] = useState(false);
  if (!shown) {
    return (
      <span className="masked">
        <span className="value value-masked">{S.maskedValue}</span>
        <button type="button" className="link-button" aria-label={S.showHidden(name)} onClick={() => setShown(true)}>{S.showValue}</button>
      </span>
    );
  }
  return (
    <span className="masked">
      <span className="value value-string">{value}</span>
      <button type="button" className="link-button" aria-label={S.hideShown(name)} onClick={() => setShown(false)}>{S.hideValue}</button>
    </span>
  );
}

function Primitive({ value, full }: { value: unknown; full: boolean }) {
  if (typeof value === 'string') {
    const text = !full && value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
    return <span className="value value-string">{`"${text}"`}</span>;
  }
  if (value === null) return <span className="value value-null">null</span>;
  return <span className="value value-other">{String(value)}</span>;
}

function Node({ name, value, depth, full }: { name: string | null; value: unknown; depth: number; full: boolean }) {
  const [open, setOpen] = useState(depth < OPEN_LEVELS);
  const label = name ?? '';
  const row = (content: ReactNode) => (
    <li className="node" data-testid="data-node" data-key={label}>{content}</li>
  );
  if (isMasked(value)) {
    return row(<>{name !== null && <span className="key">{name}</span>}<MaskedValue name={label || S.fallbackName} value={value.value} /></>);
  }
  if (value === null || typeof value !== 'object') {
    return row(<>{name !== null && <span className="key">{name}</span>}<Primitive value={value} full={full} /></>);
  }
  const isList = Array.isArray(value);
  const entries: [string, unknown][] = isList ? (value as unknown[]).map((v, i) => [String(i), v]) : Object.entries(value as Record<string, unknown>);
  const summary = isList ? S.groupList(entries.length) : S.groupObject(entries.length);
  const shown = full ? entries : entries.slice(0, MAX_ITEMS);
  return row(
    <>
      <button type="button" className="toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="chevron" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="key">{name ?? (isList ? 'list' : 'data')}</span>
        <span className="summary">{summary}</span>
      </button>
      {open && entries.length === 0 && <span className="value value-null">{isList ? S.emptyList : S.emptyObject}</span>}
      {open && entries.length > 0 && (
        <ul className="children">
          {shown.map(([k, v]) => <Node key={k} name={k} value={v} depth={depth + 1} full={full} />)}
          {shown.length < entries.length && <li className="node more">{S.moreItems(entries.length - shown.length)}</li>}
        </ul>
      )}
    </>,
  );
}

export function DataTree({ data, label, full = false }: { data: unknown; label: string; full?: boolean }) {
  // The section heading already names the data, so an object or list shows its entries directly.
  const entries: [string, unknown][] | null = Array.isArray(data)
    ? data.map((v, i) => [String(i), v])
    : typeof data === 'object' && data !== null && !isMasked(data) ? Object.entries(data) : null;
  return (
    <div className="tree" role="group" aria-label={label}>
      {entries === null
        ? isMasked(data) ? <MaskedValue name={label} value={data.value} /> : <Primitive value={data} full={full} />
        : entries.length === 0
          ? <span className="value value-null">{Array.isArray(data) ? S.emptyList : S.emptyObject}</span>
          : (
            <ul className="root">
              {(full ? entries : entries.slice(0, MAX_ITEMS)).map(([k, v]) => <Node key={k} name={k} value={v} depth={1} full={full} />)}
              {!full && entries.length > MAX_ITEMS && <li className="node more">{S.moreItems(entries.length - MAX_ITEMS)}</li>}
            </ul>
          )}
    </div>
  );
}
