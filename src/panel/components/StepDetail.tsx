// The expanded part of a step card: its data as trees, the function chain, and the plain-language note.
import { useCallback, useState } from 'react';
import { explain } from '../glossary';
import { frameLocation, ownFrames } from '../frames';
import type { Frame } from '../../shared/stack';
import type { Step } from '../story/types';
import { S, stepSentence } from '../strings';
import { DataTree } from './DataTree';
import { Overlay } from './Overlay';
import { stepSections, stepStack, type Section } from './stepData';
import { useLocated } from './useLocated';

const MAX_FRAMES = 12;

function shortFile(url: string): string {
  try { return new URL(url).pathname.split('/').filter(Boolean).slice(-2).join('/') || url; } catch { return url; }
}

function FrameRow({ frame }: { frame: Frame }) {
  const loc = useLocated(frameLocation(frame));
  const where = loc ? `${loc.file}:${loc.line}` : `${shortFile(frame.url)}:${frame.line}`;
  return (
    <li className="frame" data-testid="frame">
      <span className="frame-fn">{frame.fn ? `${frame.fn}()` : S.anonymousFunction}</span>
      <span className="frame-where">{where}</span>
    </li>
  );
}

function FunctionChain({ stack }: { stack: string }) {
  const frames = ownFrames(stack).slice(0, MAX_FRAMES);
  return (
    <section className="detail-section" data-testid="function-chain">
      <h4>{S.chainHeading}</h4>
      {frames.length === 0 ? <p className="muted">{S.chainEmpty}</p> : (
        <>
          <p className="muted small">{S.chainHelp}</p>
          <ol className="frames">{frames.map((f, i) => <FrameRow key={i} frame={f} />)}</ol>
        </>
      )}
    </section>
  );
}

export function Sections({ sections, full }: { sections: Section[]; full: boolean }) {
  return (
    <>
      {sections.map((section) => (
        <section className="detail-section" key={section.id} data-testid="detail-section" data-section={section.id}>
          <h4>{section.label}</h4>
          {section.text !== undefined && <p className="plain-text">{section.text}</p>}
          {section.data !== undefined && <DataTree data={section.data} label={section.label} full={full} />}
          {section.note && <p className="muted small">{section.note}</p>}
        </section>
      ))}
    </>
  );
}

export function StepDetail({ step, panelId }: { step: Step; panelId: string }) {
  const [large, setLarge] = useState(false);
  const closeLarge = useCallback(() => setLarge(false), []);
  const sections = stepSections(step);
  const stack = stepStack(step);
  const note = explain(step);
  return (
    <div className="step-body" id={panelId} data-testid="step-expanded">
      <Sections sections={sections} full={false} />
      {stack !== null && <FunctionChain stack={stack} />}
      {step.confidence === 'probable' && <p className="probable-help">{S.probablyRelatedHelp}</p>}
      {note && (
        <section className="note" data-testid="note">
          <h4>{S.explainHeading}</h4>
          <p><strong>{note.title}.</strong> {note.text}</p>
        </section>
      )}
      {sections.length > 0 && (
        <button type="button" className="button" data-testid="open-larger" onClick={() => setLarge(true)}>{S.openLarger}</button>
      )}
      {large && (
        <Overlay title={stepSentence(step)} onClose={closeLarge}>
          <Sections sections={sections} full />
        </Overlay>
      )}
    </div>
  );
}
