// The Lua prelude of music programs. It runs in three chunks, in this order:
//   1. the PICO-8 helpers shared with song scripts (HELPERS) and MUSIC_GLUE below: print, printh, rnd and srand
//      for a page without a screen, and music(n), which here has no patterns to play;
//   2. the music library itself (music.lua, the same file as the games console's), under the chunk name "=music",
//      while the standard libraries are still there for it to keep what it needs (as in the console);
//   3. HIDE: string, table, coroutine, debug and the rest removed, so programs see what PICO-8 has.
// The song API of song scripts (song, track, play(section), loop(section)) is not there: in a music program loop and
// play are the music library's.
export const MUSIC_GLUE = String.raw`
local _H = {}
for _, name in _pairs({ "print", "rnd", "seed" }) do
  local g = "__host_" .. name
  _H[name] = _ENV[g]
  if _H[name] == nil then _error("internal: the host function " .. g .. " is missing") end
  _ENV[g] = nil
end

-- PICO-8's print(text, x, y, colour) draws on the screen; Casperaki has no screen, so print takes one value and
-- writes it as a line under the program.
function print(v, ...)
  if _select("#", ...) > 0 then
    _error("print takes one value here (Casperaki has no screen to place text on): join values with .., like print(\"bar \" .. n)", 0)
  end
  _H.print(_tostr(v))
end
-- printh writes to the console's log in PICO-8; here it is a line under the program too.
function printh(v) _H.print(_tostr(v)) end

function rnd(x)
  if _type(x) == "table" then
    if #x == 0 then return nil end
    return x[flr(_H.rnd(#x)) + 1]
  end
  if x == nil then x = 1 end
  return _H.rnd(x)
end
function srand(n) _H.seed(n) end

-- music(n) plays the console's music patterns (made in its music editor); Casperaki has none. The music library
-- keeps this as the pattern player behind music(n).
function music()
  _error("music(n) plays the games console's music patterns, and Casperaki has none: make the music with loop(...)", 0)
end
`;
