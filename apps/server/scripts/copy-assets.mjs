// tsc emits .js and nothing else. Two directories are read from disk at
// runtime and so have to be placed beside the emitted code, or the built
// server dies: the OCPP schemas on its first import, and the migrations the
// moment anyone runs db:migrate against the build. Fails loudly either way,
// because a half-copied build is worse than no build.
import { cp, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const src = join(here, '..', 'src')
const dist = join(here, '..', 'dist')

/** @type {{ from: string[], to: string[], count: string[], ext: string, atLeast: number, exactly?: number }[]} */
const jobs = [
  {
    from: ['ocpp', 'json-schemas'],
    to: ['ocpp', 'json-schemas'],
    count: ['ocpp', 'json-schemas', '1.6'],
    ext: '.json',
    atLeast: 78,
    exactly: 78,
  },
  {
    from: ['db', 'migrations'],
    to: ['db', 'migrations'],
    count: ['db', 'migrations'],
    ext: '.sql',
    atLeast: 1,
  },
]

for (const job of jobs) {
  await cp(join(src, ...job.from), join(dist, ...job.to), { recursive: true })

  const landed = (await readdir(join(dist, ...job.count))).filter(f => f.endsWith(job.ext))
  const wrong =
    job.exactly == null ? landed.length < job.atLeast : landed.length !== job.exactly

  if (wrong) {
    const wanted = job.exactly == null ? `at least ${job.atLeast}` : String(job.exactly)
    console.error(
      `copy-assets: expected ${wanted} ${job.ext} files in dist/${job.count.join('/')}, found ${landed.length}`
    )
    process.exit(1)
  }

  console.log(`copy-assets: ${landed.length} ${job.ext} -> dist/${job.to.join('/')}/`)
}
