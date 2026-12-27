/** How dw act arranges the screen, as its arguments name it. */
export type Arrangement =
  | { kind: 'halves'; left: string; right: string }
  /** PERCENT: the Explainer's width */
  | { kind: 'explainer'; left: string; percent: number }
  | { kind: 'full'; window: string }
  /** Nothing moves: the demonstration opens the app, or only closes something */
  | { kind: 'asIs'; reason: string }
