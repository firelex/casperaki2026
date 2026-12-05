# Schools on the start page, and the drum school

Date: 2026-12-05. Owner: "create a new section on the Casperaki overall homepage called 'Schools' and move the schools
from the studio app there. There should be two entry points - piano and drums. And in case we haven't built out the drum
school yet, please do it."

- **Start page:** a Schools section under the four apps, with Piano and Drums. Studio's menus no longer list Schools.
  The schools have their own header (`SchoolHeader`). `/schools` leads to the start page; signed-out visitors sign in first.
- **One set of pages for every school** (`apps/web/src/schools/school.ts`, `pages/School*.tsx`). A school brings its
  volumes, its score, its instrument and its sound. The alternative, copying the piano's pages, was rejected.
- **Drum school, volume 1 "First Beats":** 20 exercises written by hand, all in 4/4, from one hand on the snare to a
  12-bar song. Until the kick and hi-hat come together there is a rhyme to say, a syllable a stroke; after that the count.
  At most one new thing per exercise, checked by `schools/drums/checks.ts`. Volumes 2-8 show as "Coming soon".
- **Sound:** recordings of real drums (`drumExerciseSong`); the live player plays them.
- The piano school's rules hold (2026-11-29 design): no listening to the child, no count-in, no automatic repeat.
