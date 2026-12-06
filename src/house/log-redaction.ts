import { homedir } from 'node:os'

const safeCodes = new Set([
  'EACCES', 'EADDRINUSE', 'EADDRNOTAVAIL', 'EBADF', 'EBUSY', 'ECONNABORTED', 'ECONNRESET', 'EEXIST', 'EINVAL',
  'EIO', 'EISDIR', 'ELOOP', 'EMFILE', 'ENAMETOOLONG', 'ENFILE', 'ENOENT', 'ENOMEM', 'ENOSPC', 'ENOTDIR',
  'ENOTEMPTY', 'ENOTFOUND', 'ENOTSUP', 'EPERM', 'EROFS', 'ETIMEDOUT', 'ERR_SQLITE_ERROR',
  'body_too_large', 'conflict', 'cross_origin', 'feature_disabled', 'forbidden', 'idempotency_conflict',
  'internal_error', 'invalid_agent_profile', 'invalid_command_aliases', 'invalid_delivery_receipt', 'invalid_receipt', 'invalid_request',
  'invalid_schedule', 'mailbox_full', 'method_not_allowed', 'not_found', 'stale_epoch', 'unauthorized',
])

export function safeErrorCode(value: unknown): string | undefined {
  return typeof value === 'string' && safeCodes.has(value) ? value : undefined
}

export function errorDetails(error: unknown): { code?: string; error: string } {
  const outer = error as (NodeJS.ErrnoException & { cause?: NodeJS.ErrnoException }) | undefined
  const code = safeErrorCode(outer?.code) ?? safeErrorCode(outer?.cause?.code)
  const kind = error instanceof SyntaxError ? 'SyntaxError' : error instanceof TypeError ? 'TypeError'
    : error instanceof RangeError ? 'RangeError' : 'Error'
  return { code, error: code ? `${kind} (${code})` : kind }
}

// The first line and function names can contain arbitrary exception messages or runtime input.
export function safeStack(error: unknown): string | undefined {
  if (!(error instanceof Error)) return
  const description = Error.prototype.toString.call(error)
  const stack = error.stack
  if (!stack?.startsWith(description + '\n')) return
  return stack.slice(description.length + 1).split('\n').flatMap(frame => {
    const location = /^\s*at (?:.* \()?((?:file:\/\/\/|\/|[A-Za-z]:[\\/]|node:)[^()\r\n]+:\d+:\d+)\)?$/u.exec(frame)?.[1]
    if (!location) return []
    let path = location
    if (path.startsWith('file:')) {
      try { path = decodeURI(path.slice('file://'.length)) } catch { return [] }
    }
    return [path]
  }).join(' | ') || undefined
}

const sensitiveKey = /token|password|cookie|authorization|text|prompt/iu
const escapes = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
const lineBreaks = /[\r\n\u0085\u2028\u2029]+/gu

export function createLogRedactor(dataDir?: string) {
  const paths = [...(dataDir ? [[dataDir, '<dataDir>']] : []), [homedir(), '~']] as [string, string][]
  const pathPatterns = paths.sort(([a], [b]) => b.length - a.length)
    .filter(([path]) => path.length > 1)
    .map(([path, replacement]) => [new RegExp(`${escapes(path)}(?=[/\\\\]|$|[:\\s])`, 'gu'), replacement] as const)
  const secrets = new Set<string>()
  const clean = (value: string) => {
    for (const [pattern, substitute] of pathPatterns) value = value.replace(pattern, substitute)
    value = value.replace(/\bBearer\s+[^\s,;]+/giu, '[redacted]').replace(lineBreaks, ' ')
    for (const secret of secrets) value = value.replaceAll(secret, '[redacted]')
    return value.slice(0, 160)
  }
  return {
    protect(value: string) { if (value) secrets.add(value) },
    meta(allowed: readonly string[], input: Record<string, unknown>) {
      return Object.fromEntries(Object.entries(input).flatMap<readonly [string, string | boolean | number]>(([key, value]) => {
        if (!allowed.includes(key) || sensitiveKey.test(key)) return []
        if (typeof value === 'string') return [[key, clean(value)] as const]
        if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return [[key, value] as const]
        return []
      }))
    },
  }
}
