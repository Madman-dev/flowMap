import { S } from '../strings';

export function EmptyState({ kind, onReload }: { kind: 'connecting' | 'needs-reload' | 'unsupported' | 'empty'; onReload: () => void }) {
  const text = { connecting: S.connecting, 'needs-reload': S.needsReload, unsupported: S.unsupported, empty: S.empty }[kind];
  return (
    <section className="empty" data-testid="empty-state" data-kind={kind}>
      <p>{text}</p>
      {kind === 'needs-reload' && (
        <button type="button" className="button button-primary" data-testid="reload" onClick={onReload}>{S.reloadPage}</button>
      )}
    </section>
  );
}
