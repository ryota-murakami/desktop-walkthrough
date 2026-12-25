import type { ActWindow } from './windows.ts'

/** How dw act arranges the screen, as its arguments name it. */
export type Arrangement =
  | { kind: 'halves'; left: string; right: string }
  /** PERCENT: the Explainer's width */
  | { kind: 'explainer'; left: string; percent: number }
  | { kind: 'full'; window: string }
  /** Nothing moves: the demonstration opens the app, or only closes something */
  | { kind: 'asIs'; reason: string }

/** The screen that a demonstration starts from: what `readyDemonstration` needs once the user has said yes. */
export interface ActScreen {
  arrangement: Arrangement
  /** The windows as the card found them, in the order of `windowsOf`; none for `asIs` */
  before: readonly ActWindow[]
}
