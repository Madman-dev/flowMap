// What the story engine produces: stories made of steps, each step made of one or more raw events.
import type { Confidence, RawEvent } from '../../shared/events';

export type StepKind = 'action' | 'handler' | 'state' | 'redraw' | 'request' | 'response' | 'navigation' | 'error';
export type Tag = 'you' | 'page' | 'code' | 'data' | 'network';

export interface Step {
  id: string;
  kind: StepKind;
  tag: Tag;
  t: number;
  confidence: Confidence;
  bad: boolean;
  /** Who observed the step. Phase 2's server add-on will insert steps with its own source, next to `requestId`. */
  source: 'browser';
  requestId?: string;
  events: RawEvent[];   // events: 1, or several for a merged redraw
}

export interface Story {
  id: string;
  kind: 'action' | 'load' | 'navigation' | 'background';
  startedAt: number;
  open: boolean;
  hasError: boolean;
  steps: Step[];
  /** The address the story opened at: the page URL for `load`, the new address for `navigation`. */
  url?: string;
}
