// A centred overlay that covers the panel. Escape or the Close button closes it, and focus goes
// back to the button that opened it.
import { useEffect, useRef, type ReactNode } from 'react';
import { S } from '../strings';

export function Overlay({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab') {
        // Keep keyboard focus inside the overlay.
        const nodes = [...(closeRef.current?.closest('[role="dialog"]')?.querySelectorAll<HTMLElement>('button, [tabindex]') ?? [])].filter((n) => !n.hasAttribute('disabled'));
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [onClose]);
  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label={title} data-testid="overlay">
      <div className="overlay-bar">
        <h2 className="overlay-title">{title}</h2>
        <button type="button" className="button" ref={closeRef} onClick={onClose}>{S.closeLarger}</button>
      </div>
      <div className="overlay-body">{children}</div>
    </div>
  );
}
