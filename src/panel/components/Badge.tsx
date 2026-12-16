import { S } from '../strings';

export function Badge({ full, usesReact }: { full: boolean; usesReact: boolean }) {
  return (
    <header className={`badge ${full ? 'badge-full' : 'badge-limited'}`} data-testid="badge" data-level={full ? 'full' : 'limited'}>
      {/* A page without React may or may not be compressed: the panel cannot tell, so it does not claim it. */}
      <p className="badge-title">{full ? S.badgeFull : usesReact ? S.badgeLimited : S.badgeLimitedPlain}</p>
      {(full || usesReact) && <p className="badge-note">{full ? S.badgeFullNote : S.badgeLimitedNote}</p>}
      {!usesReact && <p className="badge-note">{S.badgeNoReact}</p>}
    </header>
  );
}
