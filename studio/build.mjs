import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'

const root = resolve('../skills/aniwaffle-dubbing-studio')
async function emit(path, content) {
  if (process.argv.includes('--check')) {
    if ((await readFile(path, 'utf8')) !== content)
      throw Error('Rebuild ' + relative(root, path) + ' with npm run build')
  } else await writeFile(path, content)
}
async function bundle(entry, output, options) {
  const result = await build({
    entryPoints: ['src/' + entry],
    outfile: resolve(root, output),
    write: false,
    bundle: true,
    charset: 'utf8',
    ...options,
  })
  for (const file of result.outputFiles) await emit(file.path, file.text)
}
await bundle('cli.ts', 'scripts/studio.mjs', {
  target: 'node20',
  platform: 'node',
  format: 'esm',
  banner: { js: '// Generated from studio/src by studio/build.mjs. Uses Node built-ins only.' },
})
await bundle('ui/main.tsx', 'assets/studio-ui.js', {
  target: 'es2022',
  platform: 'browser',
  loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  format: 'iife',
  minify: true,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
})
const notices = await Promise.all(
  ['react', 'react-dom', 'scheduler'].map(
    async (name) => name + '\n' + (await readFile('node_modules/' + name + '/LICENSE', 'utf8')).trim(),
  ),
)
await emit(resolve(root, 'assets/NOTICES.txt'), notices.join('\n\n') + '\n')
