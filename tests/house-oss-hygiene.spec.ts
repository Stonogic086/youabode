import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../scripts/check-oss-hygiene.mjs', import.meta.url))
const ignore = fileURLToPath(new URL('../.gitignore', import.meta.url))
const temp = realpathSync(tmpdir())
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' }
let root: string
const git = (args: string[], input?: string | Buffer) => execFileSync('git', args, { cwd: root, input, env }).toString().trim()
const check = () => spawnSync(process.execPath, [script], { cwd: root, env, encoding: 'utf8' })
function put(path: string, text: string | Buffer, tracked = true) {
  const target = join(root, path)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, text)
  if (tracked) {
    const oid = git(['hash-object', '-w', '--stdin'], text)
    git(['update-index', '-z', '--index-info'], `100644 ${oid}\t${path}\0`)
  }
}

beforeEach(() => {
  root = mkdtempSync(join(temp, 'oss-hygiene-test-'))
  git(['init', '--quiet'])
  copyFileSync(ignore, join(root, '.gitignore'))
})
afterEach(() => {
  if (dirname(realpathSync(root)) !== temp || !basename(root).startsWith('oss-hygiene-test-')) throw new Error('Unexpected fixture directory')
  rmSync(root, { recursive: true, force: true })
})

describe('House OSS release hygiene', () => {
  it('checks all tracked locations for required private filenames, even under a nested ignore negation', () => {
    const paths = [ 'x/.env', '.env.production',
      'x/.envrc', 'x/.hidden.overlay.json', 'x/ledgers/key', 'a/history/key', 'wal/rec', 'a/.house-data/member',
      'a/blueprint_draft.json', 'blueprint_published.json', 'a/draft_blueprint.json', 'blueprint.json', 'baked_house.json',
      'world_state.json', 'schedule.json', 'active_sessions_index.json', 'l1_history.json', 'recent_activity_log.json',
      'house_config.json', 'a/session_ledger_id.json', 'a/.house-transaction.json', 'idempotency.v1.json',
      'x/idempotency.v1.json.bak', 'x/house_config.json.abc.tmp', '.session_secret', 'a/.session_secret.abc.tmp',
      'a/.youabode.lock.sqlite', 'a/.youabode.lock.sqlite-wal', 'user_data/house/private', 'a/user_data/house/private' ]
    const ignored = git(['check-ignore', '--no-index', '-z', '--stdin'], paths.join('\0') + '\0').split('\0').filter(Boolean)
    expect(new Set(ignored)).toEqual(new Set(paths))
    put('x/.gitignore', '!.env\n')
    for (const path of paths) put(path, '{}')
    const result = check()
    expect(result.status, result.stderr).toBe(1)
    for (const path of paths) expect(result.stderr).toContain(`${JSON.stringify(path)}:private-tracked-path`)
  })

  it('locates member leaks without echoing secrets or following credential-bearing links', () => {
    const fake = 'a9B.Fake7+key1234', login = 'fixture-person'
    const cases: Array<[string, string, string]> = [
      ['src/a.ts', `headers = { Authorization: 'Bearer ${fake}' }`, 'bearer-literal'],
      ['scripts/headers', `curl -H "Cookie: lang=en; sid=${fake}"`, 'cookie-literal'],
      ['docs/curl.md', `curl --cookie 'sid="${fake}"'`, 'cookie-literal'],
      ['docs/session.md', `Set-Cookie: sid="${fake}"; Max-Age=31536000`, 'cookie-literal'],
      ['docs/deep/guide.md', `file:///Users/${login}/notes`, 'personal-home-path'],
      ['CHANGELOG.rst', `C:\\\\Users\\\\${login}\\\\Documents`, 'personal-home-path'],
      ['LICENSE', `/home/${login}/.ssh/id`, 'personal-home-path'],
      ['README.md', `data:image/png;base64,${'A'.repeat(2048)}\nAAAA`, 'embedded-image-base64'],
      ['src/fixtures/not-exempt.ts', `HOUSE_API_TOKEN=${fake}`, 'house-credential-literal'],
    ]
    for (const [path, line] of cases) put(path, 'first line\n' + line)
    const result = check()
    expect(result.status).toBe(1)
    for (const [path, , reason] of cases) expect(result.stderr).toContain(`${JSON.stringify(path)}:2: ${reason}`)
    expect(result.stderr).not.toContain(fake)
    expect(result.stderr).not.toContain(login)
  })

  it('allows source references, parameterized headers, small illustrations and untracked local files', () => {
    put('src/templates.ts', `const file = 'world_state.json'; // Cookie: sid=$SESSION\n// Bearer authentication; /home/dsh/var/state`)
    put('README.md', `Authorization: Bearer $HOUSE_TOKEN\nSet-Cookie: session=<VALUE>; Max-Age=31536000\nconst HOUSE_API_TOKEN = process.env.SIDECAR_KEY\ndata:image/png;base64,${'A'.repeat(2048)}`)
    put('outside/host-config', 'Authorization: Bearer synthetic-1234567890') // outside content scope
    put('docs/untracked.md', 'Authorization: Bearer synthetic-1234567890', false)
    put('x/.env', 'LOCAL=1', false)
    put('a/not-history/blueprint.json.txt', 'safe')
    if (process.platform !== 'win32') {
      symlinkSync('../docs/untracked.md', join(root, 'src/linked'))
      const oid = git(['hash-object', '-w', '--stdin'], '../docs/untracked.md')
      git(['update-index', '-z', '--index-info'], `120000 ${oid}\tsrc/linked\0`)
    }
    const result = check()
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('0 findings')
  })

  it('checks committed/index bytes even when only the working tree shows the fix', () => {
    const path = 'docs/historical.md'
    put(path, 'Authorization: Bearer committed-synthetic123')
    const tree = git(['write-tree'])
    const commit = git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit-tree', tree, '-m', 'fixture'])
    git(['update-ref', 'HEAD', commit]) // Only this isolated, disposable test repository.
    put(path, 'Authorization: Bearer $TOKEN', false)
    expect(git(['diff', '--cached', '--name-only'])).toBe('')
    const result = check()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain(`"${path}":1: bearer-literal (index)`)
    expect(result.stderr).not.toContain('committed-synthetic123')
  })

  it('does not let an unstaged edit or deleted working copy hide a secret staged for distribution', () => {
    put('src/staged.ts', 'Authorization: Bearer private-test-123')
    put('src/staged.ts', 'clean', false)
    const path = 'docs/不存在.md'
    const oid = git(['hash-object', '-w', '--stdin'], 'Set-Cookie: sid=makebelieve123')
    git(['update-index', '-z', '--index-info'], `100644 ${oid}\t${path}\0`)
    put('docs/working.md', 'clean')
    put('docs/working.md', 'Authorization: Bearer private-test-456', false)
    const result = check()
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('"src/staged.ts":1: bearer-literal (index)')
    expect(result.stderr).toContain(`"${path}":1: cookie-literal (index)`)
    expect(result.stderr).toContain('"docs/working.md":1: bearer-literal (worktree)')
  })
})
