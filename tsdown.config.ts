import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { defineConfig } from 'tsdown'
// Match Vite’s ?raw imports: web styles are embedded in the browser bundle.
const raw = { name: 'raw',
  resolveId: (source: string, importer?: string) => source.endsWith('?raw') && importer ? resolve(dirname(importer), source) : undefined,
  load: (id: string) => id.endsWith('?raw') ? { code: `export default ${JSON.stringify(readFileSync(id.slice(0, -4), 'utf8'))}`, moduleType: 'js' as const }
    : undefined }
export default defineConfig([
  // Two entries share one runtime chunk; importing the ESM library never executes the CLI.
  { name: 'youabode', entry: { index: 'src/house/sidecar-library.ts', cli: 'src/house/sidecar-cli.ts' },
    outDir: 'lib/youabode', platform: 'node', format: 'esm', target: 'node22', fixedExtension: true,
    clean: true, dts: true, sourcemap: false,
    deps: { alwaysBundle: [/^zod(?:\/|$)/], onlyBundle: ['zod'], onlyImport: [] },
    outputOptions: { entryFileNames: '[name].mjs', chunkFileNames: 'shared.mjs' } },
  { name: 'youabode-settings', entry: { settings: 'src/house/settings.ts' },
    outDir: 'lib/youabode', platform: 'neutral', format: 'esm', target: 'es2022', fixedExtension: true,
    clean: false, dts: true, sourcemap: false,
    deps: { alwaysBundle: [/^zod(?:\/|$)/], onlyBundle: ['zod'], onlyImport: [] },
    outputOptions: { entryFileNames: '[name].mjs' } },
  { name: 'house-web', entry: { app: 'src/house-web/main.tsx' }, outDir: 'lib/house-web',
    platform: 'browser', format: 'esm', target: 'es2022', minify: true, dts: false, clean: false, plugins: [raw],
    deps: { alwaysBundle: [/^react(?:-dom)?(?:\/|$)/, /^scheduler(?:\/|$)/, /^zod(?:\/|$)/], onlyBundle: ['react', 'react-dom', 'scheduler', 'zod'] },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') }, copy: ['src/house-web/index.html'],
    outputOptions: { entryFileNames: 'app.js' } },
  { name: 'house-preview-runtime', entry: { 'house-core': 'src/house/core.ts', 'house-http': 'src/house/http-server.ts' },
    outDir: 'lib/house-preview', platform: 'node', format: 'esm', target: 'node22', dts: false, clean: false,
    deps: { neverBundle: ['zod'] }, outputOptions: { entryFileNames: '[name].js' } },
])
