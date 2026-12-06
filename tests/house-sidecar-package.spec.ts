import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '..')

it('ships both exports, serves the UI without node_modules and excludes local data from the archive', () => {
  const parent = realpathSync(tmpdir())
  const temp = mkdtempSync(join(parent, 'house-package-'))
  const out = join(temp, 'built')
  const web = join(temp, 'web')
  const env = { ...process.env, NODE_PATH: '', HOUSE_API_TOKEN: randomUUID() }
  const run = (file: string, args: string[], cwd = root) => execFileSync(file, args,
    { cwd, env, encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] })
  const build = (name: string, dir: string) => run(process.execPath, [join(root, 'node_modules/tsdown/dist/run.mjs'), '--filter', name, '--out-dir', dir])
  try {
    build('youabode', out)
    build('youabode-settings', out)
    build('house-web', web)
    const packager = pathToFileURL(join(root, 'scripts/package-house-sidecar.mjs')).href
    run(process.execPath, ['--input-type=module', '-e',
      `import { assembleHousePackage } from ${JSON.stringify(packager)}; await assembleHousePackage(...process.argv.slice(1))`, out, web])
    writeFileSync(join(out, 'world_state.json'), '{}')
    writeFileSync(join(out, '.env.private'), 'FIXTURE=never_ship')
    const [archive] = JSON.parse(run('npm', ['pack', out, '--json', '--offline', '--ignore-scripts', '--cache', join(temp, 'npm-cache')], temp)) as { filename: string; files: { path: string }[] }[]
    expect(archive!.filename).toMatch(/^youabode-/)
    expect(archive!.files.map(({ path }) => path).sort()).toEqual([
      'LICENSE', 'README.md', 'THIRD_PARTY_LICENSES.txt', 'cli.mjs', 'house-web/app.js', 'house-web/index.html',
      'index.d.mts', 'index.mjs', 'package.json', 'settings.d.mts', 'settings.mjs', 'shared.mjs',
    ].sort())
    run('tar', ['-xf', archive!.filename], temp)
    const pkg = join(temp, 'package')
    const pkgManifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'))
    const rootManifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    expect(pkgManifest.name).toBe('youabode')
    expect(pkgManifest.version).toBe(rootManifest.version)
    expect(pkgManifest.description).toMatch(/\S/)
    expect(pkgManifest.publishConfig).toEqual({ access: 'public' })
    expect(pkgManifest.dependencies).toBeUndefined()
    expect(pkgManifest.exports['./settings']).toEqual({ types: './settings.d.mts', import: './settings.mjs' })
    expect(readFileSync(join(pkg, 'settings.mjs'), 'utf8')).not.toContain('node:')
    run(process.execPath, ['cli.mjs', '--help'], pkg)
    writeFileSync(join(pkg, 'consumer.mts'), `
      import { HouseCore, HouseStorage, createHouseSidecar, type HouseV1ContextRequest, type HouseV1MetaResponse } from 'youabode'
      const request: HouseV1ContextRequest = { scope: 'test', turnId: '1', mode: 'snapshot' }
      const enabled = (meta: HouseV1MetaResponse) => meta.features.move
      void [HouseCore, HouseStorage, createHouseSidecar, request, enabled]
    `)
    run(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '--noEmit', '--strict', '--target', 'ES2024',
      '--module', 'NodeNext', 'consumer.mts'], pkg)
    run(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict'
      import { HouseCore, HouseStorage, createHouseSidecar } from 'youabode'
      assert.equal(typeof HouseStorage, 'function')
      const sidecar = await createHouseSidecar({ host: '127.0.0.1', port: 0, dataDir: process.argv[1], token: process.env.HOUSE_API_TOKEN })
      try {
        assert(sidecar.core instanceof HouseCore)
        const read = path => fetch(sidecar.url + path)
        assert.match(await (await read('/')).text(), /app\.js/)
        assert.match((await read('/app.js')).headers.get('content-type'), /javascript/)
        assert.equal((await read('/v1/meta')).status, 401)
        const meta = await fetch(sidecar.url + '/v1/meta', { headers: { Authorization: 'Bearer ' + process.env.HOUSE_API_TOKEN } })
        assert.equal((await meta.json()).published, false)
      } finally { await sidecar.close() }
    `, join(temp, 'user-data')], pkg)
  } finally {
    if (realpathSync(temp) !== temp || !temp.startsWith(join(parent, 'house-package-'))) throw new Error('Unexpected temporary path')
    rmSync(temp, { recursive: true, force: true })
  }
}, 120_000)
