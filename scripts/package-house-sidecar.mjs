import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const require = createRequire(import.meta.url)
const thirdParty = ['react', 'react-dom', 'scheduler', 'zod']

// Copy named build inputs only, never the working directory, host package or a dataDir.
export async function assembleHousePackage(out, web) {
  const host = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const files = ['cli.mjs', 'index.mjs', 'index.d.mts', 'settings.mjs', 'settings.d.mts', 'shared.mjs', 'house-web/app.js', 'house-web/index.html', 'THIRD_PARTY_LICENSES.txt']
  await mkdir(join(out, 'house-web'), { recursive: true })
  for (const file of ['app.js', 'index.html']) await copyFile(join(web, file), join(out, 'house-web', file))
  await copyFile(join(root, 'LICENSE'), join(out, 'LICENSE'))
  await copyFile(join(root, 'docs/house-sidecar.md'), join(out, 'README.md'))
  const notices = await Promise.all(thirdParty.map(async name => {
    const resolver = name === 'scheduler' ? createRequire(require.resolve('react-dom/package.json')) : require
    const dir = dirname(resolver.resolve(`${name}/package.json`))
    return `${name}\n${await readFile(join(dir, 'LICENSE'), 'utf8')}`
  }))
  await writeFile(join(out, 'THIRD_PARTY_LICENSES.txt'), notices.join('\n'))
  const manifest = { name: host.name, version: host.version, type: host.type, license: host.license,
    description: host.description, publishConfig: { access: 'public' },
    author: host.author, repository: host.repository,
    engines: { node: host.engines.node }, bin: { youabode: './cli.mjs' },
    exports: {
      '.': { types: './index.d.mts', import: './index.mjs' },
      './settings': { types: './settings.d.mts', import: './settings.mjs' },
    },
    types: './index.d.mts', files }
  await writeFile(join(out, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
  await chmod(join(out, 'cli.mjs'), 0o755)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await assembleHousePackage(join(root, 'lib/youabode'), join(root, 'lib/house-web'))
}
