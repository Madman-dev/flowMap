import type { Story, Step } from '../story/types';
import { S, storyTitle } from '../strings';
import { StepCard } from './StepCard';

export function Timeline({ story, isOpen, onToggle, pageUrl }: { story: Story; isOpen: (step: Step) => boolean; onToggle: (step: Step) => void; pageUrl: string | undefined }) {
  return (
    <section className="timeline" aria-labelledby="timeline-heading" data-testid="timeline" data-story-id={story.id}>
      <h2 id="timeline-heading" className="section-heading">{S.stepsHeading}</h2>
      <p className="timeline-title" data-testid="timeline-title">{storyTitle(story)}</p>
      {story.steps.length === 0 ? <p className="muted">{S.noSteps}</p> : (
        <ol className="steps">
          {story.steps.map((step, i) => (
            <StepCard key={step.id} step={step} number={i + 1} open={isOpen(step)} onToggle={() => onToggle(step)} pageUrl={pageUrl} />
          ))}
        </ol>
      )}
    </section>
  );
}
