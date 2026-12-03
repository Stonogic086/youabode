import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathExemption } from './policy.mjs';

export function git(root, args, input) {
  const result = spawnSync('git', ['--no-optional-locks', '-C', root, ...args], {
    input,
    maxBuffer: 512 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error('git ' + args.join(' ') + ': ' + result.stderr.toString().trim());
  }
  return result.stdout;
}

export function repositoryRoot(cwd = process.cwd()) {
  return git(cwd, ['rev-parse', '--show-toplevel']).toString().trim();
}

function records(output) {
  return output.toString('utf8').split('\0').filter(Boolean);
}

export function indexEntries(root) {
  return records(git(root, ['ls-files', '--stage', '-z'])).map((record) => {
    const match = /^(\d+) ([0-9a-f]+) (\d)\t([\s\S]+)$/.exec(record);
    if (!match || match[3] !== '0') throw new Error('Unmerged or invalid index entry: ' + record);
    return { mode: match[1], oid: match[2], path: match[4] };
  });
}

export function stagedSizePaths(root) {
  // Treat a rename as deletion plus addition so the destination is checked.
  return new Set(records(git(root, [
    'diff', '--cached', '--no-renames', '--ita-invisible-in-index', '--name-only', '--diff-filter=AMT', '-z',
  ])));
}

export function treeEntries(root, tree) {
  return records(git(root, ['ls-tree', '-rz', '--full-tree', tree])).map((record) => {
    const match = /^(\d+) (\w+) ([0-9a-f]+)\t([\s\S]+)$/.exec(record);
    if (!match) throw new Error('Invalid tree entry: ' + record);
    return { mode: match[1], oid: match[3], path: match[4] };
  });
}

export function* snapshotFiles(root, entries, cache = new Map()) {
  const eligible = entries.filter(({ mode, path }) => /^100(644|755)$/.test(mode) && !pathExemption(path));
  const missing = [...new Set(eligible.map(({ oid }) => oid))].filter((oid) => !cache.has(oid));
  // Batch by object count to avoid one subprocess per file and unbounded output.
  for (let start = 0; start < missing.length; start += 64) {
    const ids = missing.slice(start, start + 64);
    const output = git(root, ['cat-file', '--batch'], ids.join('\n') + '\n');
    let offset = 0;
    for (const oid of ids) {
      const end = output.indexOf(10, offset);
      const header = output.subarray(offset, end).toString();
      const match = /^([0-9a-f]+) blob (\d+)$/.exec(header);
      if (!match || match[1] !== oid) throw new Error('Invalid blob response: ' + header);
      const size = Number(match[2]);
      offset = end + 1;
      if (offset + size >= output.length) throw new Error('Truncated blob: ' + oid);
      cache.set(oid, Buffer.from(output.subarray(offset, offset + size)));
      offset += size + 1;
    }
  }
  for (const { path, oid } of eligible) yield { path, bytes: cache.get(oid) };
}

export function* worktreeFiles(root) {
  const paths = new Set(records(git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])));
  for (const path of [...paths].sort()) {
    if (pathExemption(path)) continue;
    const absolute = join(root, path);
    let stat;
    try {
      stat = lstatSync(absolute);
    } catch (error) {
      if (error.code === 'ENOENT') continue; // Worktree deletion, not a snapshot deletion.
      throw error;
    }
    if (stat.isFile()) yield { path, bytes: readFileSync(absolute) };
  }
}

function hasCommit(root, oid) {
  const result = spawnSync('git', ['-C', root, 'cat-file', '-e', oid + '^{commit}'], { stdio: 'ignore' });
  return result.status === 0;
}

export function outgoingCommits(root, input) {
  const commits = new Set();
  for (const line of input.split('\n').filter((line) => line.trim())) {
    const fields = line.trim().split(/\s+/);
    if (fields.length !== 4 || !fields[1].match(/^[0-9a-f]{40,64}$/) || !fields[3].match(/^[0-9a-f]{40,64}$/)) {
      throw new Error('Invalid pre-push ref update: ' + line);
    }
    const [, local, , remote] = fields;
    if (/^0+$/.test(local)) continue; // Remote ref deletion contains no pushed tree.
    if (!hasCommit(root, local)) throw new Error('Pushed ref must resolve to a local commit: ' + local);
    const args = ['rev-list', local];
    // A missing remote object/new remote falls back to all local ancestry, never just the tip.
    if (!/^0+$/.test(remote) && hasCommit(root, remote)) args.push('^' + remote);
    for (const commit of git(root, args).toString().trim().split('\n').filter(Boolean)) commits.add(commit);
  }
  return [...commits];
}
