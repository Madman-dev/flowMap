// One numbered step: the plain sentence first, the technical line second, a small tag, and a
// "probably related" mark when the tool inferred the step belongs to the action.
import type { Step } from '../story/types';
import { S, stepDetail, stepSentence, withLocation } from '../strings';
import { stepLocationSource } from '../frames';
import { StepDetail } from './StepDetail';
import { useLocated } from './useLocated';

export function StepCard({ step, number, open, onToggle, pageUrl }: { step: Step; number: number; open: boolean; onToggle: () => void; pageUrl: string | undefined }) {
  const loc = useLocated(stepLocationSource(step));
  const detail = withLocation(stepDetail(step, pageUrl), loc);
  const panelId = `detail-${step.id}`;
  return (
    <li
      className={`step${step.bad ? ' step-bad' : ''}${step.confidence === 'probable' ? ' step-probable' : ''}`}
      data-testid="step"
      data-kind={step.kind}
      data-bad={String(step.bad)}
      data-confidence={step.confidence}
      data-open={String(open)}
    >
      <button type="button" className="step-head" aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={onToggle}>
        <span className="step-number" aria-hidden="true">{number}</span>
        <span className="step-main">
          <span className="sr-only">{S.stepNumber(number)}. {step.bad ? S.problem : ''} </span>
          <span className="step-sentence" data-testid="step-sentence">{stepSentence(step)}</span>
          <span className="step-detail" data-testid="step-detail-line">{detail}</span>
          {step.confidence === 'probable' && <span className="probable" data-testid="probable" title={S.probablyRelatedHelp}>{S.probablyRelated}</span>}
        </span>
        <span className="step-marks">
          <span className={`tag tag-${step.tag}`} data-testid="step-tag">{S.tagLabels[step.tag]}</span>
        </span>
        <span className="chevron" aria-hidden="true">{open ? '▾' : '▸'}</span>
      </button>
      {open && <StepDetail step={step} panelId={panelId} />}
    </li>
  );
}
