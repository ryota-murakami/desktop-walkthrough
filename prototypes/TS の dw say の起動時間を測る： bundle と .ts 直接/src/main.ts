import { run } from './run.ts'
import { say } from './say.ts'

// `dw say` alone: what loads when each command is a module of its own
run({ say })
