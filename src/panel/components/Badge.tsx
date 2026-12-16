import { S } from '../strings';

export function Badge({ full, usesReact }: { full: boolean; usesReact: boolean }) {
  return (
    <header className={`badge ${full ? 'badge-full' : 'badge-limited'}`} data-testid="badge" data-level={full ? 'full' : 'limited'}>
      <p className="badge-title">{full ? S.badgeFull : S.badgeLimited}</p>
      <p className="badge-note">{full ? S.badgeFullNote : S.badgeLimitedNote}</p>
      {!usesReact && <p className="badge-note">{S.badgeNoReact}</p>}
    </header>
  );
}
