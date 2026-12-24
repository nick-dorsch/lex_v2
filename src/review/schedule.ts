/** How well a card was remembered. */
export type Grade = 'again' | 'hard' | 'good' | 'easy';
export const GRADES: Grade[] = ['again', 'hard', 'good', 'easy'];

export interface ReviewState {
  /** Days until the next revision; 0 while the word is new or being relearned. */
  interval: number;
  /** How fast the interval grows: each "good" multiplies it by this. */
  ease: number;
  /** Times the card has been answered. */
  count: number;
  /** Times it was forgotten after having been learned. */
  lapses: number;
}

export const NEW_CARD: ReviewState = { interval: 0, ease: 2.5, count: 0, lapses: 0 };

const MIN_EASE = 1.3;
const DAY = 24 * 60;
/** A card not yet learned comes back this soon after "again", and this soon after "hard". */
const AGAIN_MINUTES = 1;
const HARD_MINUTES = 10;
/** A learned card that was forgotten comes back this soon. */
const LAPSE_MINUTES = 10;
const HARD_FACTOR = 1.2;
const FIRST_GOOD_DAYS = 1;
const FIRST_EASY_DAYS = 4;
const EASY_BONUS = 1.3;

/**
 * The card's next state after an answer, and how long until it is due. A simplified form of
 * the SM-2 scheme Anki uses, with its four answers: intervals grow by the card's ease, "easy"
 * raises the ease, "hard" lowers it and barely grows the interval, and forgetting lowers it
 * further and starts the interval again.
 */
export function schedule(state: ReviewState, grade: Grade): ReviewState & { dueInMinutes: number } {
  const count = state.count + 1;
  const learned = state.interval > 0;
  if (grade === 'again') {
    return {
      interval: 0,
      ease: learned ? Math.max(MIN_EASE, state.ease - 0.2) : state.ease,
      count,
      lapses: state.lapses + (learned ? 1 : 0),
      dueInMinutes: learned ? LAPSE_MINUTES : AGAIN_MINUTES,
    };
  }
  if (!learned) {
    if (grade === 'hard') return { ...state, count, dueInMinutes: HARD_MINUTES };
    const interval = grade === 'easy' ? FIRST_EASY_DAYS : FIRST_GOOD_DAYS;
    return { interval, ease: grade === 'easy' ? state.ease + 0.15 : state.ease, count, lapses: state.lapses, dueInMinutes: interval * DAY };
  }
  const [factor, ease, least] =
    grade === 'hard'
      ? [HARD_FACTOR, Math.max(MIN_EASE, state.ease - 0.15), 1]
      : grade === 'good'
        ? [state.ease, state.ease, 1]
        : [state.ease * EASY_BONUS, state.ease + 0.15, 2];
  const interval = Math.max(state.interval + least, Math.round(state.interval * factor));
  return { interval, ease, count, lapses: state.lapses, dueInMinutes: interval * DAY };
}

/** "10 min", "4 d", "3 mo", "1.5 y". */
export function describeWait(minutes: number): string {
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const days = minutes / (24 * 60);
  if (days < 1) return `${Math.round(minutes / 60)} h`;
  if (days < 30) return `${Math.round(days)} d`;
  if (days < 365) return `${Math.round(days / 30)} mo`;
  return `${Math.round((days / 365) * 10) / 10} y`;
}
