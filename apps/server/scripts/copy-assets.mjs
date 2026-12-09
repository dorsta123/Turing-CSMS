// tsc emits .js and nothing else. The OCPP loader reads its schema directory at
// runtime, so the JSON has to be placed beside the emitted code or the built
// server dies on its first import. Fails loudly if the set is incomplete.
import { cp, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const EXPECTED = 78

const here = fileURLToPath(new URL('.', import.meta.url))
const from = join(here, '..', 'src', 'ocpp', 'json-schemas')
const to = join(here, '..', 'dist', 'ocpp', 'json-schemas')

await cp(from, to, { recursive: true })

const landed = (await readdir(join(to, '1.6'))).filter(f => f.endsWith('.json'))

if (landed.length !== EXPECTED) {
  console.error(
    `copy-assets: expected ${EXPECTED} OCPP schemas in dist, found ${landed.length}`
  )
  process.exit(1)
}

console.log(`copy-assets: ${landed.length} OCPP schemas -> dist/ocpp/json-schemas/1.6/`)
