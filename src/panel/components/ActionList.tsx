// "Recent actions": newest first, a red dot on an action whose story contains an error.
import type { Story } from '../story/types';
import { S, storyTitle } from '../strings';

export function ActionList({ stories, selectedId, onSelect }: { stories: Story[]; selectedId: string | null; onSelect: (id: string) => void }) {
  return (
    <section className="actions" aria-labelledby="actions-heading">
      <h2 id="actions-heading" className="section-heading">{S.recentActions}</h2>
      <ul className="action-list" data-testid="stories">
        {stories.map((story) => {
          const selected = story.id === selectedId;
          return (
            <li
              key={story.id}
              data-testid="story"
              data-story-id={story.id}
              data-kind={story.kind}
              data-open={String(story.open)}
              data-has-error={String(story.hasError)}
              data-selected={String(selected)}
              data-step-kinds={story.steps.map((s) => s.kind).join(' ')}
            >
              <button type="button" className={`action${selected ? ' action-selected' : ''}`} aria-pressed={selected} onClick={() => onSelect(story.id)}>
                <span className={`dot${story.hasError ? ' dot-error' : ''}`} data-testid={story.hasError ? 'error-dot' : undefined} aria-hidden="true" />
                <span className="action-text">
                  <span className="action-title" data-testid="story-title">{storyTitle(story)}</span>
                  <span className="action-meta">
                    <span data-testid="story-steps">{S.stepsCount(story.steps.length)}</span>
                    {story.open && <span className="live">{S.stillListening}</span>}
                  </span>
                </span>
                {story.hasError && <span className="sr-only">{S.hadError}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
