import { isUtf8 } from 'node:buffer';

export const MAX_LINES = 800;
export const MAX_STAGED_BYTES = 20_000;
export const MAX_MARKDOWN_STAGED_BYTES = 40_000;

export function stagedByteLimit(path) {
  return path.toLowerCase().endsWith('.md') ? MAX_MARKDOWN_STAGED_BYTES : MAX_STAGED_BYTES;
}

export function pathExemption(path) {
  if (path === 'pnpm-lock.yaml') return 'generated pnpm dependency lock';
  if (path.startsWith('lib/')) return 'generated package build output';
  if (path.startsWith('coverage/')) return 'generated test coverage';
  if (path.startsWith('node_modules/')) return 'installed third-party dependencies';
  if (path.startsWith('.artifacts/')) return 'generated local artifacts';
  return null;
}

export function countLines(bytes) {
  if (!bytes.length) return 0;
  let lines = bytes[bytes.length - 1] === 10 ? 0 : 1;
  for (const byte of bytes) {
    if (byte === 10) lines++;
  }
  return lines;
}

export function inspectFile(path, bytes, checkStagedBytes = false) {
  const exempt = pathExemption(path);
  if (exempt) return { exempt };
  if (bytes.includes(0) || !isUtf8(bytes)) return { exempt: 'binary content' };
  const lines = countLines(bytes);
  const byteLimit = stagedByteLimit(path);
  const excessByteCount = checkStagedBytes && bytes.length > byteLimit ? bytes.length : undefined;
  if (lines <= MAX_LINES && excessByteCount === undefined) return { lines };
  return {
    lines,
    violation: true,
    ...(excessByteCount === undefined ? {} : { byteCount: excessByteCount, byteLimit }),
  };
}
