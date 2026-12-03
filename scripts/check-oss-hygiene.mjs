import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { git, indexEntries, repositoryRoot } from './file-size/git.mjs'

// Positive path rules come from our shipped policy, not the target worktree's
// effective ignores (a nested !exception must never pardon a tracked file).
function privatePaths(root) {
  const ignore = readFileSync(new URL('../.gitignore', import.meta.url), 'utf8')
  const section = /^# BEGIN OSS private paths[^\n]*\n([\s\S]+?)^# END OSS private paths$/m.exec(ignore)
  if (!section) throw new Error('Missing OSS private path rules')
  const patterns = section[1].trim().split(/\r?\n/)
  if (patterns.some(p => !p || /^[!#]/.test(p))) throw new Error('Invalid OSS private path rule')
  const variants = patterns.flatMap(p => p.endsWith('.json') || p === '.session_secret'
    ? [p, p + '.bak', p + '.*.tmp', p + '.bak.*.tmp'] : [p])
  return git(root, ['ls-files', '-ci', '-z', ...variants.map(p => `--exclude=${p}`)])
    .toString().split('\0').filter(Boolean)
}

function contentScope(path) {
  return /^(?:src|scripts|docs)\//.test(path) || (!path.includes('/') &&
    (/\.(?:md|markdown|mdx|txt|rst|adoc|asciidoc|html?)$/i.test(path) || /^(?:readme|license|licence|notice|changelog|authors|copying|security|contributing)$/i.test(path)))
}

const personalHome = /(?:^|[^\w~./-]|file:\/\/)(?:\/Users\/[\p{L}\p{N}_.-]+|\/home\/[\p{L}\p{N}_.-]+\/(?:Desktop|Documents|Downloads|\.ssh|\.aws|\.config|\.local|projects|repos|src)\b)|\b[A-Z]:[\\/]+Users[\\/]+[\p{L}\p{N}_.-]+/iu
const headerBearer = /\bAuthorization["'`]?\s*[:=]\s*["'`]?Bearer[ \t]+[a-z\d._~+/-]{8,}/i
const standaloneBearer = /\bBearer[ \t]+([a-z\d._~+/-]{16,}=*)/ig
const cookieHeader = /\b(set-cookie|cookie)["'`]?\s*[:=]\s*["'`]?|(?:^|\s)(?:--cookie|-b)(?:=|\s+)["'`]?/ig
const cookiePair = /^\s*[\w.-]+\s*=\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)'|([^\s;"'`,)]+))\s*/

function containsCookie(line) {
  for (const match of line.matchAll(cookieHeader)) {
    let rest = line.slice(match.index + match[0].length)
    for (;;) {
      const pair = cookiePair.exec(rest)
      if (!pair) break
      if (/^[a-z\d._~+/%=-]{8,}$/i.test(pair[1] ?? pair[2] ?? pair[3])) return true
      rest = rest.slice(pair[0].length)
      // Set-Cookie describes ONE cookie; later pairs are attributes such as Max-Age.
      if (match[1]?.toLowerCase() === 'set-cookie' || !rest.startsWith(';')) break
      rest = rest.slice(1)
    }
  }
  return false
}
const houseCookie = /\bhouse_session=\d{1,12}\.[a-f\d]{32}\.[a-f\d]{64}\b/i
const houseCredential = /\b(?:HOUSE_API_TOKEN|HOUSE_WEBUI_PASSWORD)["'`]?\s*(?:[:=]\s*(["'`])[a-z\d._~+/-]{8,}=*\1|=[a-z\d._~+/-]{8,}=*(?=$|[\s;#]))/i
const image = /data:image\/[\w.+-]+(?:;[\w.-]+=[\w.-]+)*;base64,/ig

function inspect(bytes, report) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8'
  const lines = new TextDecoder(encoding).decode(bytes).split(/\r\n|[\r\n]/)
  for (const [i, line] of lines.entries()) {
    if (personalHome.test(line)) report(i + 1, 'personal-home-path')
    if (headerBearer.test(line) || [...line.matchAll(standaloneBearer)].some(([, token]) =>
      // Free prose such as "Bearer authentication" is not a credential.
      !token.startsWith('/') && (/[\d.+_~-]/.test(token) || /[A-Z]/.test(token) && /[a-z]/.test(token)))) report(i + 1, 'bearer-literal')
    if (houseCookie.test(line) || containsCookie(line)) report(i + 1, 'cookie-literal')
    if (houseCredential.test(line)) report(i + 1, 'house-credential-literal')
    for (const match of line.matchAll(image)) {
      let tail = line.slice(match.index + match[0].length), count = 0, next = i + 1
      for (;;) {
        const part = /^[a-z\d+/]*={0,2}/i.exec(tail)[0]
        count += part.length
        if (count > 2048) { report(i + 1, 'embedded-image-base64'); break }
        if (next === lines.length || part.length !== tail.trimEnd().length || part.endsWith('=')) break
        tail = lines[next++].trimStart()
        if (!tail) break
      }
    }
  }
}

function run() {
  const root = realpathSync(repositoryRoot()), entries = indexEntries(root)
  const issues = new Set()
  const flag = (path, detail) => issues.add(`${JSON.stringify(path)}:${detail}`)
  for (const path of privatePaths(root)) flag(path, 'private-tracked-path')
  let scanned = 0
  for (const { path, mode, oid } of entries) {
    if (!contentScope(path) || mode === '160000') continue // submodule contents belong to its own repository
    const filename = join(root, path)
    const inspectFile = (bytes, snapshot) => inspect(bytes, (line, reason) => flag(path, `${line}: ${reason} (${snapshot})`))
    let worktree
    try {
      // lstat below protects the leaf only. Reject a redirected parent before opening any content.
      if (realpathSync(dirname(filename)) !== dirname(filename)) throw new Error('Symlinked parent of ' + JSON.stringify(path))
      const stat = lstatSync(filename)
      if (stat.isFile()) worktree = readFileSync(filename)
      else if (stat.isSymbolicLink()) worktree = Buffer.from(readlinkSync(filename)) // never follow a link
    } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error }
    if (worktree) inspectFile(worktree, 'worktree')
    // Check BOTH snapshots, including unchanged HEAD/index blobs concealed by an
    // unstaged edit. Equal content hashes avoid spawning Git once per clean file.
    const worktreeOid = worktree && createHash(oid.length === 64 ? 'sha256' : 'sha1')
      .update(`blob ${worktree.length}\0`).update(worktree).digest('hex')
    if (worktreeOid !== oid) inspectFile(git(root, ['cat-file', 'blob', oid]), 'index')
    scanned++
  }
  for (const location of issues) console.error(location)
  console.log(`OSS hygiene: ${entries.length} tracked, ${scanned} content files, ${issues.size} findings`)
  if (issues.size) process.exitCode = 1
}

try { run() } catch (error) { console.error(`OSS hygiene failed: ${error.message}`); process.exitCode = 2 }
