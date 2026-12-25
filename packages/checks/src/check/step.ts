/** A step of scripts/check. */
export type Step = StaticStep | ProgramStep | LeftOutStep

interface Named {
  /** What stands over its lines, and in the last lines when it failed. */
  name: string
  /** A check of the documents: it runs with --docs too, so it needs Node alone, on Linux too. */
  docs?: true
}

/** A check that reads the tree in this process. */
export interface StaticStep extends Named {
  kind: 'static'
  /** Gives the problems it finds, none for a pass. `note` prints a line that is no problem. */
  find: (root: string, note: (line: string) => void) => string[]
  after?: readonly string[]
}

/** A program that runs beside the others. */
export interface ProgramStep extends Named {
  kind: 'program'
  command: string
  args: readonly string[]
  /** Over the environment of the run. */
  env?: Record<string, string>
  /** The steps that have to end first. One that does not run is not waited for. */
  after?: readonly string[]
  /** The lines of its output to print; all when left out. */
  print?: RegExp
  /**
   * Its lines come while it runs, for whoever sits at the screen. Only for a step that runs alone: the lines of another one
   * would stand between them.
   */
  live?: true
  /** The statuses with which the program says that it could not look: neither a failure nor a pass. */
  couldNotLook?: { statuses: readonly number[]; program: string }
}

/** A step this machine cannot run. */
export interface LeftOutStep extends Named {
  kind: 'leftOut'
  why: string
  /** With --strict it is no pass: what the last line then says. */
  notChecked?: string
}
