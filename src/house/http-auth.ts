import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const cookieName = 'house_session'
const lifetimeSeconds = 7 * 24 * 60 * 60
const sign = (key: Buffer, message: string) => createHmac('sha256', key).update(message).digest('hex')
const equal = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const fingerprint = (key: Buffer, passcode: string) => sign(key, `passcode\0${passcode}`)

/** Verifies the console passcode and signs session cookies with a key rotated on passcode changes. */
export class HouseHttpAuth {
  private active: { key: Buffer; fingerprint: string; required: boolean } | undefined

  constructor(private readonly dataDir: string, private readonly now = Date.now) {}

  async configure(passcode: string): Promise<boolean> {
    const previous = this.active
    if (previous && equal(previous.fingerprint, fingerprint(previous.key, passcode))) return false
    const file = join(this.dataDir, '.session_secret')
    if (!previous) {
      const stored = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return ''
        throw error
      })
      const match = /^([\da-f]{64})\n([\da-f]{64})\n$/u.exec(stored)
      if (match) {
        const key = Buffer.from(match[1]!, 'hex')
        if (equal(match[2]!, fingerprint(key, passcode))) {
          this.active = { key, fingerprint: match[2]!, required: passcode !== '' }
          return false
        }
      } else if (!stored && !passcode) {
        const key = randomBytes(32)
        this.active = { key, fingerprint: fingerprint(key, ''), required: false }
        return false
      }
    }
    const key = randomBytes(32)
    const digest = fingerprint(key, passcode)
    const temporary = `${file}.${randomBytes(8).toString('hex')}.tmp`
    await mkdir(this.dataDir, { recursive: true })
    try {
      await writeFile(temporary, `${key.toString('hex')}\n${digest}\n`, { mode: 0o600, flag: 'wx' })
      await rename(temporary, file)
    } finally {
      await rm(temporary, { force: true })
    }
    this.active = { key, fingerprint: digest, required: passcode !== '' }
    return previous !== undefined
  }

  get required(): boolean { return this.active?.required ?? false }

  verify(passcode: string, secure: boolean): string | null {
    const state = this.active
    if (!state || !state.required || !equal(state.fingerprint, fingerprint(state.key, passcode))) return null
    const expires = Math.floor(this.now() / 1000) + lifetimeSeconds
    const payload = `${expires}.${randomBytes(16).toString('hex')}`
    const token = `${payload}.${sign(state.key, `session\0${payload}`)}`
    return `${cookieName}=${token}; Path=/; Max-Age=${lifetimeSeconds}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`
  }

  allows(cookie: string | undefined): boolean {
    if (!this.required) return true
    const value = cookie?.split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
    const match = /^(\d{1,12})\.([\da-f]{32})\.([\da-f]{64})$/u.exec(value ?? '')
    return !!match && Number(match[1]) > Math.floor(this.now() / 1000)
      && equal(match[3]!, sign(this.active!.key, `session\0${match[1]}.${match[2]}`))
  }
}
