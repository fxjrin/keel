import { execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'
import { REPO_ROOT } from './accounts.js'

// Vercel's Build Output API: static files plus one function that serves the desk API.
const output = resolve(REPO_ROOT, '.vercel/output')
const fn = join(output, 'functions/api.func')

const writeJson = (path: string, value: unknown): void =>
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)

rmSync(output, { recursive: true, force: true })
mkdirSync(fn, { recursive: true })

execFileSync('pnpm', ['--filter', '@keel/web', 'build'], {
  cwd: REPO_ROOT,
  stdio: 'inherit',
  env: { ...process.env, VITE_KEEL_API: '/api' },
})
cpSync(join(REPO_ROOT, 'web/dist'), join(output, 'static'), { recursive: true })

await build({
  entryPoints: [join(REPO_ROOT, 'services/desk/src/hosted.ts')],
  outfile: join(fn, 'index.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // CommonJS dependencies inside the bundle still call require for Node built-ins.
  banner: {
    js: "import { createRequire } from 'node:module';const require = createRequire(import.meta.url);",
  },
})
cpSync(join(REPO_ROOT, 'evidence'), join(fn, 'evidence'), { recursive: true })

writeJson(join(fn, '.vc-config.json'), {
  runtime: 'nodejs22.x',
  handler: 'index.mjs',
  launcherType: 'Nodejs',
  shouldAddHelpers: false,
  supportsResponseStreaming: true,
  memory: 2048,
  maxDuration: 60,
})
writeJson(join(output, 'config.json'), {
  version: 3,
  routes: [
    {
      src: '/api/desk',
      headers: { 'cache-control': 'public, s-maxage=30, stale-while-revalidate=600' },
      continue: true,
    },
    {
      // The replay is part of the build, and a new deployment empties this cache.
      src: '/api/replay(/.*)?',
      headers: { 'cache-control': 'public, s-maxage=86400' },
      continue: true,
    },
    { src: '/api/(.*)', dest: '/api' },
    { handle: 'filesystem' },
  ],
})
