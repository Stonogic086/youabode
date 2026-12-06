#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { inspectFile, MAX_LINES, MAX_STAGED_BYTES } from './policy.mjs';
import { git, indexEntries, outgoingCommits, repositoryRoot, snapshotFiles, stagedSizePaths, treeEntries, worktreeFiles } from './git.mjs';

export function checkSize({ root = repositoryRoot(), mode = 'worktree', input = '', report = console.error } = {}) {
  let checked = 0;
  const violations = [];
  const check = (files, context, stagedPaths = new Set()) => {
    for (const { path, bytes } of files) {
      const result = inspectFile(path, bytes, stagedPaths.has(path));
      if (!result.exempt) checked++;
      if (result.violation) {
        const finding = { path, lines: result.lines, context };
        if (result.byteCount !== undefined) {
          finding.byteCount = result.byteCount;
          finding.byteLimit = result.byteLimit;
        }
        violations.push(finding);
      }
    }
  };
  if (mode === 'worktree') {
    check(worktreeFiles(root), 'worktree');
  } else if (mode === 'index') {
    check(snapshotFiles(root, indexEntries(root)), 'index', stagedSizePaths(root));
  } else if (mode === 'push') {
    const seenTrees = new Set();
    const blobs = new Map();
    for (const commit of outgoingCommits(root, input)) {
      const tree = git(root, ['rev-parse', commit + '^{tree}']).toString().trim();
      if (seenTrees.has(tree)) continue;
      seenTrees.add(tree);
      check(snapshotFiles(root, treeEntries(root, tree), blobs), commit);
    }
  } else {
    throw new Error('Expected mode: worktree, index or push');
  }
  for (const { path, lines, context, byteCount, byteLimit } of violations) {
    const findingPrefix = '[file-size] ' + context + ' ' + JSON.stringify(path) + ': ';
    if (lines > MAX_LINES) report(findingPrefix + lines + ' lines (limit ' + MAX_LINES + ')');
    if (byteCount !== undefined) report(findingPrefix + byteCount + ' staged bytes (limit ' + (byteLimit ?? MAX_STAGED_BYTES) + ')');
  }
  report('[file-size] ' + mode + ': ' + checked + ' text files checked; ' + violations.length + ' over limit.');
  if (violations.length) report('[file-size] Split maintained files by responsibility; do not compress lines.');
  return { checked, violations };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const mode = process.argv[2] || 'worktree';
    process.exitCode = checkSize({ mode, input: mode === 'push' ? readFileSync(0, 'utf8') : '' }).violations.length ? 1 : 0;
  } catch (error) {
    console.error('[file-size] Failed closed: ' + error.message);
    process.exitCode = 1;
  }
}
