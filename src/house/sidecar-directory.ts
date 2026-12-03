import { lstat, mkdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Marks a startup diagnostic whose text is safe to show in a CLI log. */
export class HouseSidecarStartupError extends Error {}

const absent = (error: unknown) => (error as NodeJS.ErrnoException)?.code === 'ENOENT'

// Resolve existing ancestors before we create anything, including symlinked temp directories.
async function physicalPath(path: string): Promise<string> {
  try { return await realpath(path) }
  catch (error) {
    const parent = dirname(path)
    if (!absent(error) || parent === path) throw error
    return join(await physicalPath(parent), basename(path))
  }
}

function contains(parent: string, child: string): boolean {
  const path = relative(parent, child)
  return !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`)
}

export async function acquireSidecarDirectory(directory: string, staticDirectory: string) {
  const dataDir = await physicalPath(resolve(directory))
  const staticDir = await physicalPath(resolve(staticDirectory))
  if (contains(staticDir, dataDir) || contains(dataDir, staticDir)) {
    throw new HouseSidecarStartupError('House dataDir and WebUI static directory must be separate.')
  }
  for (let current = dataDir; ; current = dirname(current)) {
    const inRepo = await lstat(join(current, '.git')).then(() => true, error => {
      if (absent(error)) return false
      throw error
    })
    if (inRepo) throw new HouseSidecarStartupError('House dataDir must be outside Git working trees.')
    if (current === dirname(current)) break
  }
  await mkdir(dataDir, { recursive: true, mode: 0o700 })
  // OS file locks vanish on crash, without stale PID heuristics or an unlink/reacquire race.
  // Keep the empty SQLite file: unlinking an inode while another process opens it splits the lock.
  const db = new DatabaseSync(join(dataDir, '.youabode.lock.sqlite'))
  try { db.exec('BEGIN EXCLUSIVE') }
  catch (error) {
    db.close()
    if ((error as { errcode?: number }).errcode === 5) throw new HouseSidecarStartupError('House dataDir is locked by another sidecar.')
    throw error
  }
  return { dataDir, release: () => db.close() }
}
