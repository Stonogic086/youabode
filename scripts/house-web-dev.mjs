import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'

const { values } = parseArgs({ options: {
  fixture: { type: 'string', default: 'gallery' }, port: { type: 'string' },
  watch: { type: 'boolean' }, 'no-build': { type: 'boolean' }, help: { type: 'boolean' },
} })
const fixtures = ['gallery', 'cold', 'live', 'dnd', 'review']
if (values.help) {
  console.log(`npm run house:preview -- [--fixture=${fixtures.join('|')}] [--port=18790] [--watch] [--no-build]`)
  process.exit(0)
}
const fixture = values.fixture
if (!fixtures.includes(fixture)) throw new Error('Unknown house fixture. Use --help for options.')
const port = values.port === undefined ? undefined : Number(values.port)
if (port !== undefined && (!/^\d+$/u.test(values.port) || !Number.isSafeInteger(port) || port < 0 || port > 65535)) {
  throw new Error('Preview port must be an integer from 0 to 65535.')
}
const root = fileURLToPath(new URL('../', import.meta.url))
const controller = new AbortController()
const abort = () => controller.abort()
process.once('SIGINT', abort)
process.once('SIGTERM', abort)

function build(target, ...options) {
  const isolated = process.platform !== 'win32'
  const args = [join(root, 'node_modules/tsdown/dist/run.mjs'), '--filter', target, ...options]
  const child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit', detached: isolated })
  const stop = () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    try { if (isolated) process.kill(-child.pid, 'SIGTERM'); else child.kill() }
    catch (error) { if (error.code !== 'ESRCH') throw error }
  }
  const done = new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0 || controller.signal.aborted) resolve()
      else reject(new Error(`tsdown ${target} exited (${code ?? signal})`))
    })
  }).finally(() => controller.signal.removeEventListener('abort', stop))
  controller.signal.addEventListener('abort', stop, { once: true })
  if (controller.signal.aborted) stop()
  return done
}

async function seed(core) {
  if (fixture === 'cold') return
  const templates = core.getTemplates().templates
  const template = templates.find(entry => entry.id === (fixture === 'gallery' ? 'two-bedroom' : 'one-bedroom'))
  await core.publish({ blueprint: template.blueprint, expectedPublishedRevision: 0 })
  if (fixture === 'review') {
    const { schedule } = await core.bootstrap()
    await core.saveSchedule({ expectedUpdatedAt: schedule.updatedAt,
      slots: schedule.slots.map(slot => slot.deletable ? { ...slot, needsReview: true, reviewReason: '预览场景：请核对落脚点' } : slot) })
  }
}

let dataDir, core, server, watching
try {
  if (!values['no-build']) {
    await build('house-preview-runtime')
    if (!controller.signal.aborted) await build('house-web')
  }
  if (!controller.signal.aborted) {
    const [{ HouseCore }, { HouseHttpServer }] = await Promise.all([
      import('../lib/house-preview/house-core.js'), import('../lib/house-preview/house-http.js'),
    ])
    dataDir = await mkdtemp(join(tmpdir(), 'house-web-preview-'))
    const now = new Date(2026, 0, 1, fixture === 'dnd' ? 1 : 12).getTime()
    core = new HouseCore({ dataDir, now: () => now })
    await core.start()
    await seed(core)
    server = new HouseHttpServer(core, { staticDir: join(root, 'lib/house-web') })
    await server.start({ ...core.getConfig().webUi, ...(port === undefined ? {} : { port }) })
    console.log(`House ${fixture} preview: http://127.0.0.1:${server.address().port}/`)
    if (values.watch && !controller.signal.aborted) {
      watching = build('house-web', '--watch').catch(error => { console.error(error.message); process.exitCode = 1; abort() })
    }
    if (!controller.signal.aborted) await new Promise(resolve => controller.signal.addEventListener('abort', resolve, { once: true }))
  }
} finally {
  abort()
  try { await Promise.all([server?.stop(), watching]) }
  finally {
    try { await core?.stop() }
    finally { if (dataDir) await rm(dataDir, { recursive: true, force: true }) }
  }
}
