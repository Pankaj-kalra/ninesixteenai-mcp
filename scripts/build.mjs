// Bundles the hidden page (website video code + fonts) into dist/. Run after changing engine/ or page/.
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '..')
fs.rmSync(path.join(root, 'dist'), { recursive: true, force: true })
await build({
  absWorkingDir: root,
  entryPoints: { main: 'page/main.ts' },
  outdir: 'dist',
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  minify: true,
  legalComments: 'none',
  alias: { '@ffmpeg/ffmpeg': './page/ffmpeg-shim.ts', '@ffmpeg/util': './page/ffmpeg-shim.ts' },
  loader: { '.woff2': 'file' },
  assetNames: 'fonts/[name]-[hash]',
  plugins: [{
    // Every font also has an old .woff copy; Chrome and Edge only need .woff2.
    name: 'woff2-only',
    setup: (b) => b.onLoad({ filter: /@fontsource[\\/].*\.css$/ }, (a) => ({
      contents: fs.readFileSync(a.path, 'utf8').replace(/,\s*url\([^)]*\.woff\)\s*format\(['"]woff['"]\)/g, ''),
      loader: 'css',
    })),
  }],
})
fs.copyFileSync(path.join(root, 'page/index.html'), path.join(root, 'dist/index.html'))
console.log('built dist/')
