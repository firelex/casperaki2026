// Checks the fingers written in piano pieces (src/schools/piano/pieces/*.abc) against the school's fingering rules
// (src/schools/piano/FINGERING.md). Usage: npx tsx scripts/check-piece-fingering.ts [--adult] <file.abc>…
// --adult: a grown pianist's hand (the concert pieces, Henle level 5 and up); else a child's.
// Prints each problem, and the count of fingered notes; exits 1 when any piece breaks a rule.
import { readFileSync } from 'node:fs'
import abcjs from 'abcjs'

import { checkPieceFingering, pieceVoices } from '../src/schools/piano/pieceFingering'

const args = process.argv.slice(2)
const size = args[0] === '--adult' ? 'adult' : 'child'
let bad = 0
for (const file of size === 'adult' ? args.slice(1) : args) {
  const [tune] = abcjs.parseOnly(readFileSync(file, 'utf8'))
  if (!tune) throw new Error(`${file}: abcjs read no tune`)
  tune.setUpAudio({})
  const problems = checkPieceFingering(tune, size)
  const voices = pieceVoices(tune)
  const counts = voices.map((v) => `${v.name}: ${v.notes.filter((n) => n.fingers.length > 0).length} of ${v.notes.length} notes fingered`).join('; ')
  console.log(`${file}: ${problems.length === 0 ? 'OK' : `${problems.length} problem(s)`} (${counts})`)
  for (const p of problems) console.log(`  ${p}`)
  if (problems.length > 0) bad++
}
process.exit(bad > 0 ? 1 : 0)
