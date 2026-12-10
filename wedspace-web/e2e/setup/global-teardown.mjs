import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default async function globalTeardown() {
  execFileSync(process.execPath, [path.join(__dirname, 'e2e-db.cjs'), 'teardown'], {
    stdio: 'inherit',
  })
}
