import { spawn } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { describe, expect, onTestFinished, test } from 'vitest'

import { ROOT } from '../lib/root.ts'
import { type Ended, eventually, linesIn, startProgram } from '../testing/scripts.ts'
import { program, runIn, tree } from '../testing/tree.ts'

const IN_AQUA = path.join(ROOT, 'scripts/in-aqua')

/** Each command of a test sleeps for this run's own number of seconds, so that a process it left is found by it. */
const SLEEP = `97${process.pid}`

/** How many processes of this run's commands are there. */
const processes = (): number => runIn('/', 'pgrep', ['-f', `^sleep ${SLEEP}`]).stdout.split('\n').length - 1

/**
 * A Mac of a test's own: a home, a temporary folder, and a stand-in for launchctl: a shell outside the screen session, a
 * screen session or none (`no-session`), and jobs that start without the caller's environment, in a process group of their
 * own, and stay on the list until bootout. bootout returns before the job is gone, as the real one may. `refuses`: launchd
 * does not take the job; `stays`: it does not let it go.
 */
function mac() {
  const root = tree({ manager: 'Background\n', 'home/state/.kept': '' })
  const at = (...names: string[]): string => path.join(root, ...names)
  for (const folder of ['jobs', "it's tmp", 'folder with spaces']) mkdirSync(at(folder))
  program(root, 'bin/launchctl', [
    '#!/bin/bash',
    `cd "${root}" || exit 1`,
    'echo "$1" >> calls',
    'case "$1" in',
    '  managername) cat manager ;;',
    '  print) case "$2" in gui/*/*) [ -e "jobs/${2##*/}" ] ;; *) [ ! -e no-session ] ;; esac ;;',
    '  bootstrap)',
    '    [ ! -e refuses ] || exit 5',
    '    [ "$(plutil -extract LimitLoadToSessionType raw "$3") $(plutil -extract RunAtLoad raw "$3")" = "Aqua true" ] || exit 5',
    '    words=()',
    '    for ((i = 0; i < $(plutil -extract ProgramArguments raw "$3"); i++)); do words+=("$(plutil -extract "ProgramArguments.$i" raw "$3")"); done',
    `    perl -e 'setpgrp; exec @ARGV' env -i HOME="${root}/home" PATH=/usr/bin:/bin "\${words[@]}" < /dev/null > /dev/null 2>&1 &`,
    '    echo "$!" > "jobs/$(plutil -extract Label raw "$3")" ;;',
    '  bootout)',
    '    [ ! -e stays ] || exit 5',
    '    job="jobs/${2##*/}"',
    '    pid=$(cat "$job") || exit 3',
    '    ( kill -TERM "$pid"; while kill -0 "$pid"; do sleep 0.02; done; kill -TERM -- "-$pid"; rm "$job" ) > /dev/null 2>&1 & ;;',
    'esac',
  ])
  const env = {
    HOME: at('home'),
    TMPDIR: at("it's tmp"),
    PATH: `${root}/bin:${process.env['PATH']}`,
    DW_HOME: at('home/state'),
  }
  const start = (args: readonly string[], more: Record<string, string> = {}, cwd = root) =>
    startProgram(IN_AQUA, args, { env: { ...env, ...more }, cwd })
  return {
    at,
    env,
    start,
    inAqua: (...args: string[]) => start(args).ended,
    bash: (command: string) => start(['/bin/bash', '-c', command]).ended,
    mark: (name: string, text = '') => writeFileSync(at(name), text),
    unmark: (name: string) => rmSync(at(name)),
    /** The pids of the jobs that launchd has. */
    jobs: () => readdirSync(at('jobs')).map((name) => Number(readFileSync(at('jobs', name), 'utf8'))),
    /** What a run left: its job, its folder, a process of its command. */
    left: () => ({
      jobs: readdirSync(at('jobs')).length,
      // The interpreter's own cache of compiled code is none of the run's
      folders: readdirSync(at("it's tmp")).filter((name) => name.startsWith('in-aqua.')).length,
      processes: processes(),
    }),
    /** The walkthrough's HUD: a process that hud.pid names. The function it gives ends it. */
    walkthrough: (): (() => void) => {
      const hud = spawn('/bin/sleep', ['60'])
      onTestFinished(() => void hud.kill())
      writeFileSync(at('home/state/hud.pid'), `${hud.pid}\n`)
      return () => {
        hud.kill()
        rmSync(at('home/state/hud.pid'))
      }
    },
  }
}

type Mac = ReturnType<typeof mac>

const NOTHING = { jobs: 0, folders: 0, processes: 0 }

/** Says its last words when it is told to end. */
const slow = (mark: string): string =>
  `trap 'echo its last words; exit 9' TERM; sleep ${SLEEP} & touch '${mark}'; sleep ${SLEEP} & wait`

/** Starts a command and waits until it runs. */
async function begun({ start, at, jobs }: Mac, command: string) {
  rmSync(at('began'), { force: true })
  const run = start(['/bin/bash', '-c', command])
  await eventually(() => existsSync(at('began')) && jobs().some((pid) => pid > 0))
  return run
}

describe.runIf(process.platform === 'darwin')('scripts/in-aqua (issue 264)', () => {
  // Value: protects=the command gets its arguments byte for byte, this folder, the variables that are named and no other
  //   one, its lines in the order they were written when both outputs go to one place, and hands its two outputs and its
  //   exit status over as they are
  //   fails_when=a failed check passes for a good one, an argument is split or expanded, the two outputs mix or lose their
  //   end, a variable of the caller's session (a token, a session id) goes along, or the command starts elsewhere
  //   no_claim=the real launchd (tried by hand, the results stand on the issue)
  test('scripts/in-aqua hands over the arguments, the folder and the named variables alone, and brings back both outputs and the exit status, of two runs at once too', async () => {
    // Arrange
    const { at, env, inAqua, bash, left } = mac()
    const say = program(at(), 'say', [
      '#!/bin/bash',
      `printf '%s\\0' "$PWD" "$@" "\${DW_WORD-}" "\${LANG-}" "$HOME" "\${NOT_NAMED-none}" > "$HOME/said"`,
      'echo "to the error output" >&2',
      `perl -e 'print "x" x 300000, "end\\n"'`,
      'exit 5',
    ])
    const words = ['two words', 'it\'s "q"', '日本語 $HOME `id` \\', '', 'a\nline', '--probe', '<&>']
    // Act: each output in a file of its own
    const folder = at('folder with spaces')
    const said = runIn(folder, IN_AQUA, [say, ...words], {
      ...env,
      DW_WORD: 'a "b" $c',
      LANG: 'ja_JP.UTF-8',
      NOT_NAMED: 'secret',
    })
    const codes: number[] = []
    for (const command of ['true', 'false', 'kill -KILL $$', 'exit 2']) {
      codes.push((await bash(command)).status)
    }
    const absent = await inAqua('no-such-program')
    const mixed = await bash('for i in 1 2 3 4 5; do echo "o$i"; echo "e$i" >&2; done')
    const both = await Promise.all([
      bash('for i in 1 2 3; do echo a; sleep 0.03; done; exit 3'),
      bash('for i in 1 2 3; do echo b; sleep 0.03; done; exit 4'),
    ])
    // Assert
    expect(readFileSync(at('home/said'), 'utf8').split('\0').slice(0, -1)).toEqual([
      realpathSync(folder),
      ...words,
      'a "b" $c',
      'ja_JP.UTF-8',
      at('home'),
      'none',
    ])
    expect([said.status, said.stdout.length, said.stdout.slice(-4), said.stderr]).toEqual([
      5,
      300_004,
      'end\n',
      'to the error output\n',
    ])
    expect(codes).toEqual([0, 1, 137, 2])
    expect(absent.status).toBe(127)
    expect(absent.output).toContain('no-such-program')
    expect(mixed.output.split('\n').join(' ')).toBe('o1 e1 o2 e2 o3 e3 o4 e4 o5 e5 ')
    expect(both).toEqual<Ended[]>([
      { status: 3, output: 'a\na\na\n' },
      { status: 4, output: 'b\nb\nb\n' },
    ])
    expect(left()).toEqual(NOTHING)
  })

  // Value: protects=whichever way a run ends, its command and what that started end with it, and neither the job nor a file
  //   stays, and what the command says of its end still comes: a signal, a second one meanwhile, a caller that is killed
  //   itself, a reader that went away, a reader that stands still, a command that ignores TERM or starts process groups of
  //   its own, a walkthrough that begins (its HUD comes first: 7), a job that is killed, and a launchd that does not take
  //   the job (2). A job that launchd does not let go is said, with the command that ends it
  //   fails_when=a stopped check goes on out of sight beside the user's work, or launchctl list fills with jobs
  //   no_claim=the real launchd, tried by hand
  test('scripts/in-aqua leaves no job, no file and no process, whichever way its command ends', async () => {
    // Arrange
    const here = mac()
    const { at, env, inAqua, jobs, left, mark, start, unmark, walkthrough } = here
    const began = at('began')
    /** Whether the command's last words came, and that nothing is left */
    const over = ({ status, output }: Ended): string => {
      expect(left()).toEqual(NOTHING)
      return `${status}${output.includes('its last words') ? ' said' : ''}`
    }
    // Act and assert: a signal
    for (const [signal, status] of [
      ['SIGTERM', 143],
      ['SIGINT', 130],
      ['SIGHUP', 129],
    ] as const) {
      const run = await begun(here, slow(began))
      process.kill(run.pid, signal)
      expect(over(await run.ended)).toBe(`${status} said`)
    }
    // Act and assert: a second Ctrl-C while the first one is at work
    const twice = await begun(here, `trap 'sleep 1; exit 9' TERM; sleep ${SLEEP} & touch '${began}'; wait`)
    process.kill(twice.pid, 'SIGINT')
    await sleep(200)
    process.kill(twice.pid, 'SIGINT')
    expect(over(await twice.ended)).toBe('130')
    // Act and assert: the caller itself is killed. The job sees it within a second or two
    const killed = await begun(here, slow(began))
    process.kill(killed.pid, 'SIGKILL')
    await eventually(() => JSON.stringify(left()) === JSON.stringify(NOTHING))
    // Act and assert: nohup. A terminal that closes ends nothing
    const nohup = startProgram('/bin/sh', ['-c', `trap '' HUP; exec '${IN_AQUA}' sleep 2`], {
      env,
      cwd: at(),
    })
    await eventually(() => jobs().length > 0)
    process.kill(nohup.pid, 'SIGHUP')
    expect(over(await nohup.ended)).toBe('0')
    // Act and assert: a command that ignores TERM
    const deaf = await begun(here, `trap '' TERM; touch '${began}'; exec sleep ${SLEEP}`)
    process.kill(deaf.pid, 'SIGTERM')
    expect(over(await deaf.ended)).toBe('143')
    // Act and assert: what the command started in a process group of its own, and what that started
    const group = await begun(
      here,
      `perl -e 'setpgrp; exec @ARGV' /bin/bash -c 'sleep ${SLEEP} & touch "${began}"; wait' & wait`,
    )
    process.kill(group.pid, 'SIGTERM')
    expect(over(await group.ended)).toBe('143')
    // Act and assert: a reader that went away
    const pipe = `'${IN_AQUA}' yes 2> /dev/null | head -n 1 > /dev/null; exit "\${PIPESTATUS[0]}"`
    expect(over(await startProgram('/bin/bash', ['-c', pipe], { env, cwd: at() }).ended)).toBe('141')
    // Act and assert: a reader that stands still holds up neither the signal nor the walkthrough, whose words go into the
    // pipe that is full too
    for (const [how, streams, status] of [
      ['signal', '2> /dev/null', 143],
      ['walkthrough', '2>&1', 7],
    ] as const) {
      rmSync(at('still'), { force: true })
      runIn(at(), 'mkfifo', ['still'])
      const reader = startProgram('/usr/bin/perl', ['-e', `open(my $in, "<", "still"); sleep 60`], {
        cwd: at(),
      })
      const full = `yes & touch '${began}'; wait`
      rmSync(began, { force: true })
      const run = startProgram(
        '/bin/bash',
        ['-c', `exec '${IN_AQUA}' /bin/bash -c "$1" > still ${streams}`, '_', full],
        { env, cwd: at() },
      )
      await eventually(() => existsSync(began))
      await sleep(1000)
      const ends = how === 'walkthrough' ? walkthrough() : undefined
      if (!ends) process.kill(run.pid, 'SIGTERM')
      expect((await run.ended).status, how).toBe(status)
      expect(left()).toEqual(NOTHING)
      ends?.()
      process.kill(reader.pid)
    }
    // Act and assert: a walkthrough that begins, and one that is there already
    const beside = await begun(here, slow(began))
    const walkthroughEnds = walkthrough()
    expect(over(await beside.ended)).toBe('7 said')
    rmSync(at('calls'))
    expect((await inAqua('true')).status).toBe(7)
    expect((await inAqua('--probe')).status).toBe(1)
    expect(linesIn(at('calls'))).not.toContain('bootstrap')
    walkthroughEnds()
    // Act and assert: a job that is killed
    const jobKilled = await begun(here, slow(began))
    process.kill(-jobs()[0]!, 'SIGKILL')
    expect(over(await jobKilled.ended)).toBe('1')
    // Act and assert: a launchd that does not let the job go, and one that does not take it
    mark('stays')
    const stays = await start(['true']).ended
    unmark('stays')
    for (const name of readdirSync(at('jobs'))) rmSync(at('jobs', name))
    expect(stays.status).toBe(0)
    expect(stays.output).toContain('End it by hand: launchctl bootout gui/')
    mark('refuses')
    const refused = await start(['true']).ended
    unmark('refuses')
    expect(refused.output).toContain('launchd did not take the job')
    expect(over(refused)).toBe('2')
  }, 120_000)

  // Value: protects=where nobody is logged in at the screen it says so and ends with 2, which --probe (0 or 1, and nothing
  //   run) tells from a command's own 2; in the screen session itself the command runs in its place
  //   fails_when=a check over ssh waits for ever, or launchd is used where nothing stands in the way
  test('scripts/in-aqua says when there is no screen session, and runs the command in its place inside one', async () => {
    // Arrange
    const { at, inAqua, mark, start, unmark } = mac()
    // Act and assert
    expect((await inAqua('--probe')).status).toBe(0)
    mark('no-session')
    expect((await inAqua('--probe')).status).toBe(1)
    const none = await inAqua('touch', at('ran'))
    expect([none.status, existsSync(at('ran'))]).toEqual([2, false])
    expect(none.output).toContain('no screen session')
    unmark('no-session')
    mark('manager', 'Aqua\n')
    unmark('calls')
    const inside = start(['/bin/bash', '-c', 'echo "$NOT_NAMED $$"; exit 6'], { NOT_NAMED: 'kept' })
    expect(await inside.ended).toEqual({ status: 6, output: `kept ${inside.pid}\n` })
    expect(linesIn(at('calls'))).toEqual(['managername'])
    mark('manager', 'Background\n')
    expect((await inAqua('--mistyped')).status).toBe(2)
  })

  // Value: protects=a command that runs in place of the script gets the signals as its caller had them: a pipe that is
  //   closed ends it, and what nohup ignores stays ignored; a command that is not there is said with 127
  //   fails_when=Node's own way with signals goes on into the command: `yes | head` prints an error, or a terminal that
  //   closes ends a check under nohup
  //   why_new=the script was Perl, which changes no signal; no_claim=other signals than HUP and PIPE
  test('a command that scripts/in-aqua runs in its place gets the signals as the caller had them', async () => {
    // Arrange
    const { at, env, inAqua, mark } = mac()
    mark('manager', 'Aqua\n')
    const signals = `${IN_AQUA} /usr/bin/perl -e 'print join(" ", map { $SIG{$_} // "default" } qw(HUP PIPE))'`
    const run = (command: string) => startProgram('/bin/sh', ['-c', command], { env, cwd: at() }).ended
    // Act and assert
    expect(await run(signals)).toEqual({ status: 0, output: 'default default' })
    expect(await run(`trap '' HUP; ${signals}`)).toEqual({ status: 0, output: 'IGNORE default' })
    expect(await inAqua('no-such-program')).toEqual({
      status: 127,
      output: 'in-aqua: no-such-program: No such file or directory\n',
    })
  })
})
