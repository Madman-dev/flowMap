// Looks a code position up once (through the source map) and tells the app when it resolved, so the
// badge can switch to "Full detail" as soon as any file name became readable.
import { createContext, useContext, useEffect, useState } from 'react';
import type { RawLocation } from '../../shared/events';
import { locate, type Location } from '../locate';

export const NotifyContext = createContext<() => void>(() => {});

export function useLocated(raw: RawLocation | null): Location | null {
  const notify = useContext(NotifyContext);
  const [loc, setLoc] = useState<Location | null>(null);
  const url = raw?.url;
  const line = raw?.line;
  const column = raw?.column;
  const original = raw?.original;
  useEffect(() => {
    if (url === undefined || line === undefined || column === undefined) { setLoc(null); return; }
    let cancelled = false;
    void locate({ url, line, column, original }).then((found) => {
      if (cancelled) return;
      setLoc(found);
      if (found) notify();
    });
    return () => { cancelled = true; };
  }, [url, line, column, original, notify]);
  return loc;
}
