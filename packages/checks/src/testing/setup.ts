/**
 * The environment of every test: none of the caller's git variables (a git hook exports GIT_DIR and GIT_INDEX_FILE), and
 * an author for the commits of the tests' own repositories.
 */
for (const name of Object.keys(process.env)) if (name.startsWith('GIT_')) delete process.env[name]
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
})
delete process.env['DW_PRIVATE_NAMES']
delete process.env['DW_CHECK_BASE']
