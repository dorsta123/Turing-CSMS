import { env } from 'node:process'

import { applyMigrations } from './migrate-runner.js'
import { openDatabase } from './open.js'

const file = env.DB_FILE ?? 'turing.db'
const { db, close } = openDatabase(file)
applyMigrations(db)
close()
console.log(`migrations applied to ${file}`)
