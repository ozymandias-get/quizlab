/**
 * Shared reader for `config/dependency-cruiser.cjs`, used by the three
 * architecture gates that assert against its rules.
 *
 * The config is plain JS with no type declarations; load it as-is rather
 * than widening `*.cjs` to `any` project-wide. `Rule` is the union of the
 * fields the gates read (`name` is required: a gate matches rules by name
 * prefix) and stays file-local so knip sees no unused export.
 */
import { createRequire } from 'node:module'

interface Rule {
  name: string
  severity?: string
  comment?: string
  from?: { path?: string; pathNot?: string }
  to?: { path?: string; pathNot?: string; couldNotResolve?: boolean }
}

const require = createRequire(import.meta.url)

export const depcruiseConfig = require('../../../config/dependency-cruiser.cjs') as {
  forbidden: Rule[]
  options: { tsPreCompilationDeps?: boolean }
}
