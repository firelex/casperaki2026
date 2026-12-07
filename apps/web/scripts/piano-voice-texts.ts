// Prints every sentence Casperaki can say in the piano school, with its recording's file name, as JSON lines
// ({"file": "...ogg", "text": "..."}): the input of apps/models/services/school-voice/record_lines.py.
import { BANK } from '../src/schools/piano/lines'
import { clipFile, spokenTexts } from '../src/schools/piano/voiceLines'
import { PIANO_SCHOOL } from '../src/schools/piano/volumes'

for (const text of spokenTexts(PIANO_SCHOOL, BANK)) console.log(JSON.stringify({ file: clipFile(text), text }))
