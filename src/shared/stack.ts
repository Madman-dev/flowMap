// V8 stack-trace parsing. Never throws; unknown lines are skipped.

export interface Frame { fn: string | null; url: string; line: number; column: number; async: boolean }

// "    at [async ][fn ](url:line:col)" or "    at [async ]url:line:col"
const WITH_FN = /^\s*at (async )?(.*?) \((.+):(\d+):(\d+)\)\s*$/;
const BARE = /^\s*at (async )?(.+):(\d+):(\d+)\s*$/;

export function parseStack(stack: string): Frame[] {
  if (typeof stack !== 'string' || stack === '') return [];
  const frames: Frame[] = [];
  for (const raw of stack.split('\n')) {
    const line = raw.trimEnd();
    let m = WITH_FN.exec(line);
    if (m) {
      const fn = m[2].trim();
      frames.push({ fn: fn === '' || fn === '<anonymous>' ? null : fn, url: m[3], line: Number(m[4]), column: Number(m[5]), async: !!m[1] });
      continue;
    }
    m = BARE.exec(line);
    if (m && !m[2].includes(' ')) {
      frames.push({ fn: null, url: m[2], line: Number(m[3]), column: Number(m[4]), async: !!m[1] });
    }
  }
  return frames;
}
