# Children’s songs in 3/4 and 6/8

The 4/4 bank exporter scans only the JSON files directly under
`children/`. The 3/4 and 6/8 files here go into their own metre banks
(`scripts/transcriptions/convert.py` writes
`data/vocals/precedents/metre/mlDataRaw-real-children-3-4.json` and
`-6-8.json`); files in other metres (2/4) are skipped by name.

In 3/4, one unit is a quarter note. In 6/8, one unit is an eighth note, and
`tempo`, when printed, is in dotted quarters per minute. A missing tempo
means the edition gives a verbal marking only. Form bar counts exclude an
initial pickup. Each section sample records the first eight bars of that
section, plus its pickup when present.

Brahms’ Lullaby has a checked form and an empty `sections` array pending
verification of the melody. The listing for *Humpty Dumpty* was verified
in 3/4 (Sheet Music Direct product 1212739), and no 6/8 score was verified.
