// The Lua prelude: run once in every fresh Lua state, before the script.
//
// It is made of three parts: the PICO-8 helpers (HELPERS) and the hiding of what PICO-8 does not have (HIDE) are shared
// with music programs (src/music/prelude.ts); the song API between them is the song scripts' own.
//
// It does two things:
//   1. It gives scripts PICO-8's helper functions written in Lua (add, del, deli, count, all, foreach, sub, inext,
//      rnd, srand, print, pack, unpack, cocreate, ...), copied from the games console's prelude
//      (casperaki64 apps/code/src/runtime/prelude.lua), so a child's Lua works the same in both places. The C side
//      already gives flr, ceil, min, max, mid, abs, sgn, sqrt, sin, cos, atan2, band, bor, ..., tostr, tonum, chr,
//      ord and split.
//   2. It builds the song, section, track and note objects of the music API.
//
// Why the objects are built here: Lua tables cannot cross into TypeScript (the bridge passes only nil, booleans,
// numbers and text). So the song itself stays in TypeScript (src/session.ts), and every object here is an empty Lua
// table with a metatable whose fields ask the host through plain-valued functions, by a number that names the section
// or note. Reading `n.pitch` calls the host; writing `n.pitch = 64` changes the song in TypeScript at once, so a
// refused change stops the script at the line that made it. Nothing is copied back at the end, and there is no second
// copy of the song that could drift from the first.
//
// The host functions are registered as globals named __host_*; the prelude keeps them in locals and removes the
// globals, as the console does with its own, so scripts see only the API below.
//
// Methods are called with a dot, never a colon (`bass.notes("chorus1")`): they are closures that already know their
// object. A colon call passes the object as the first argument; each method spots that and says to use a dot.
/** PICO-8's helper functions written in Lua, and pcall, xpcall and coresume that let the memory limit through. */
export const HELPERS = String.raw`
local _insert, _remove, _ssub = table.insert, table.remove, string.sub
local _pack, _unpack = table.pack, table.unpack
local _co = coroutine
local _setmt, _type, _error, _pairs, _select = setmetatable, type, error, pairs, select
local _pcall, _xpcall = pcall, xpcall
local _tostr = tostr

-- PICO-8 helpers, as the games console has them -----------------------------------------------------------------

function add(t, v, i)
  if t == nil then return nil end
  if i then _insert(t, i, v) else t[#t + 1] = v end
  return v
end

function del(t, v)
  if t == nil then return nil end
  for i = 1, #t do
    if t[i] == v then return _remove(t, i) end
  end
end

function deli(t, i)
  if t == nil then return nil end
  return _remove(t, i or #t)
end

function count(t, v)
  if t == nil then return 0 end
  if v == nil then return #t end
  local n = 0
  for i = 1, #t do if t[i] == v then n += 1 end end
  return n
end

-- Safe against deleting the current element: if it was removed, the next one slid into its slot.
function all(t)
  if t == nil then return function() end end
  local i, prev = 0, nil
  return function()
    if i == 0 or t[i] == prev then i += 1 end
    prev = t[i]
    return prev
  end
end

function foreach(t, f)
  for v in all(t) do f(v) end
end

function sub(s, i, j)
  s = tostr(s)
  i = flr(tonum(i) or 1)
  if j == true then j = i end
  j = j and flr(j) or nil
  return _ssub(s, i, j)
end

-- inext(t, i): the next index after i (0 or nil = start) and its value, as the iterator of ipairs does.
function inext(t, i)
  i = (i or 0) + 1
  local v = t[i]
  if v ~= nil then return i, v end
end

pack, unpack = _pack, _unpack
cocreate, costatus, yield = _co.create, _co.status, _co.yield

-- The memory limit must stop the script even when it catches errors itself: pcall, xpcall and coresume pass every
-- error back to the script except running out of memory, which they raise again.
local OUT_OF_MEMORY = "not enough memory"
local function limits_pass(ok, ...)
  if not ok and (...) == OUT_OF_MEMORY then _error(OUT_OF_MEMORY, 0) end
  return ok, ...
end
function pcall(f, ...) return limits_pass(_pcall(f, ...)) end
function xpcall(f, handler, ...)
  return limits_pass(_xpcall(f, function(e)
    if e == OUT_OF_MEMORY then return e end
    return handler(e)
  end, ...))
end
local _coresume = _co.resume
function coresume(c, ...) return limits_pass(_coresume(c, ...)) end

`;

/** The song API (song scripts only). It uses the locals HELPERS declares, so it runs in one chunk after them. */
const SONG_API = String.raw`
-- The host functions ------------------------------------------------------------------------------------------------

local H = {}
for _, name in _pairs({
  "print", "action",
  "song_field", "sections", "section_find", "section_field", "section_chords",
  "section_copy", "section_delete", "section_rename", "section_move", "section_set_bars",
  "tracks", "track_find", "track_field",
  "notes", "note_get", "note_set", "note_add", "note_remove", "clear",
  "hit", "unhit", "hits", "mute",
  "note_number", "note_name", "chord_notes", "scale", "random", "seed", "rnd",
}) do
  local g = "__host_" .. name
  H[name] = _ENV[g]
  if H[name] == nil then _error("internal: the host function " .. g .. " is missing") end
  _ENV[g] = nil
end

-- PICO-8's print(text, x, y, colour) draws on the screen; the music app has no screen, so print takes one value and
-- writes it as a line in the script's output box.
function print(v, ...)
  if _select("#", ...) > 0 then
    _error("print takes one value here (the music app has no screen to place text on): join values with .., like print(\"bar \" .. bar)", 0)
  end
  H.print(_tostr(v))
end

-- rnd and srand as in PICO-8, from the same seeded random numbers as random() and seed().
function rnd(x)
  if _type(x) == "table" then
    if #x == 0 then return nil end
    return x[flr(H.rnd(#x)) + 1]
  end
  -- PICO-8: rnd() with no number means rnd(1).
  if x == nil then x = 1 end
  return H.rnd(x)
end
function srand(n) H.seed(n) end

-- The music API -----------------------------------------------------------------------------------------------------

local function nocolon(obj, first, call)
  if first ~= nil and first == obj then
    _error("use a dot, not a colon: write " .. call, 0)
  end
end

local function readonly(what)
  return function(_, k)
    _error(what .. "." .. _tostr(k) .. " cannot be changed this way", 0)
  end
end

local section_ids = _setmt({}, { __mode = "k" })
local note_ids = _setmt({}, { __mode = "k" })

-- A section argument: the section's name, or a section object from song.section(...).
local function section_name(s, call)
  if _type(s) == "string" then return s end
  if _type(s) == "table" and section_ids[s] then return H.section_field(section_ids[s], "name") end
  _error(call .. " needs a section: its name (like \"verse1\") or a section from song.section(...)", 0)
end

local note_mt = {
  __index = function(n, k) return H.note_get(note_ids[n], k) end,
  __newindex = function(n, k, v) H.note_set(note_ids[n], k, v) end,
}
local function make_note(id)
  local n = _setmt({}, note_mt)
  note_ids[n] = id
  return n
end
local function note_id(n, call)
  if _type(n) == "table" and note_ids[n] then return note_ids[n] end
  _error(call .. " needs a note from track.notes(...) or track.add_note(...)", 0)
end

local function list(...)
  local t = _pack(...)
  t.n = nil
  return t
end

local function make_section(id)
  local s = {}
  s.chords = function(first)
    nocolon(s, first, "section.chords()")
    local flat = _pack(H.section_chords(id))
    local out, i = {}, 2
    for b = 1, flat[1] do
      local bar = {}
      for c = 1, flat[i] do bar[c] = flat[i + c] end
      i += flat[i] + 1
      out[b] = bar
    end
    return out
  end
  s.copy = function(first)
    nocolon(s, first, "section.copy()")
    return make_section(H.section_copy(id))
  end
  s.delete = function(first)
    nocolon(s, first, "section.delete()")
    H.section_delete(id)
  end
  s.rename = function(new_name)
    nocolon(s, new_name, "section.rename(\"new name\")")
    H.section_rename(id, new_name)
  end
  s.move_to = function(position)
    nocolon(s, position, "section.move_to(position)")
    H.section_move(id, position)
  end
  s.set_bars = function(n)
    nocolon(s, n, "section.set_bars(n)")
    H.section_set_bars(id, n)
  end
  section_ids[s] = id
  return _setmt(s, {
    __index = function(_, k) return H.section_field(id, k) end,
    __newindex = readonly("section"),
  })
end

local note_fields = { pitch = true, bar = true, beat = true, length = true, velocity = true }

local function make_track(name)
  local t = {}
  t.notes = function(section)
    nocolon(t, section, "track.notes(\"verse1\")")
    local ids = _pack(H.notes(name, section_name(section, "notes")))
    local out = {}
    for i = 1, ids.n do out[i] = make_note(ids[i]) end
    return out
  end
  t.add_note = function(section, f)
    nocolon(t, section, "track.add_note(\"verse1\", { pitch = 40, bar = 1, beat = 1, length = 1 })")
    local sec = section_name(section, "add_note")
    if _type(f) ~= "table" then
      _error("add_note needs the note as a table, like { pitch = 40, bar = 1, beat = 1, length = 1 }", 0)
    end
    for k in _pairs(f) do
      if not note_fields[k] then
        _error("a note has pitch, bar, beat, length and velocity: \"" .. _tostr(k) .. "\" is not one of them", 0)
      end
    end
    return make_note(H.note_add(name, sec, f.pitch, f.bar, f.beat, f.length, f.velocity))
  end
  t.remove_note = function(section, n)
    nocolon(t, section, "track.remove_note(\"verse1\", note)")
    H.note_remove(name, section_name(section, "remove_note"), note_id(n, "remove_note"))
  end
  t.clear = function(section)
    nocolon(t, section, "track.clear(\"verse1\")")
    H.clear(name, section_name(section, "clear"))
  end
  t.hit = function(section, drum, bar, beat)
    nocolon(t, section, "drums.hit(\"verse1\", \"snare\", bar, beat)")
    H.hit(name, section_name(section, "hit"), drum, bar, beat)
  end
  t.unhit = function(section, drum, bar, beat)
    nocolon(t, section, "drums.unhit(\"verse1\", \"snare\", bar, beat)")
    H.unhit(name, section_name(section, "unhit"), drum, bar, beat)
  end
  t.hits = function(section)
    nocolon(t, section, "drums.hits(\"verse1\")")
    local flat = _pack(H.hits(name, section_name(section, "hits")))
    local out = {}
    for i = 1, flat.n, 4 do
      out[#out + 1] = { drum = flat[i], pitch = flat[i + 1], bar = flat[i + 2], beat = flat[i + 3] }
    end
    return out
  end
  t.mute = function(section)
    nocolon(t, section, "track.mute(\"verse1\")")
    H.mute(name, section_name(section, "mute"), true)
  end
  t.unmute = function(section)
    nocolon(t, section, "track.unmute(\"verse1\")")
    H.mute(name, section_name(section, "unmute"), false)
  end
  return _setmt(t, {
    __index = function(_, k) return H.track_field(name, k) end,
    __newindex = readonly("track"),
  })
end

local song_api = {}
song_api.sections = function(first)
  nocolon(song_api, first, "song.sections()")
  local ids = _pack(H.sections())
  local out = {}
  for i = 1, ids.n do out[i] = make_section(ids[i]) end
  return out
end
song_api.section = function(name)
  nocolon(song_api, name, "song.section(\"verse1\")")
  return make_section(H.section_find(name))
end
song_api.tracks = function(first)
  nocolon(song_api, first, "song.tracks()")
  local names = _pack(H.tracks())
  local out = {}
  for i = 1, names.n do out[i] = make_track(names[i]) end
  return out
end
song_api.track = function(name)
  nocolon(song_api, name, "song.track(\"Bass\")")
  return make_track(H.track_find(name))
end
song = _setmt(song_api, {
  __index = function(_, k) return H.song_field(k) end,
  __newindex = function(_, k)
    _error("song." .. _tostr(k) .. " cannot be changed by a script: in this first version scripts change notes, drums, mutes and sections, not the tempo, key or title", 0)
  end,
})

-- Music helpers.
function note(name) return H.note_number(name) end
function note_name(n) return H.note_name(n) end
function chord_notes(symbol) return list(H.chord_notes(symbol)) end
function scale(name) return list(H.scale(name)) end
function random(low, high) return H.random(low, high) end
function seed(n) H.seed(n) end

-- Things the page does after the script has finished.
function play(section)
  if section == nil then H.action("play") else H.action("play", section_name(section, "play")) end
end
function loop(section) H.action("loop", section_name(section, "loop")) end
function stop() H.action("stop") end

`;

/** Hide what PICO-8 does not have (as the console does): the last part of every prelude. */
export const HIDE = String.raw`
-- Hide what PICO-8 does not have (as the console does).
string, table, math, coroutine, debug, io, os, package = nil, nil, nil, nil, nil, nil, nil, nil
require, dofile, loadfile, load, loadstring, collectgarbage, module = nil, nil, nil, nil, nil, nil, nil
`;

export const PRELUDE = HELPERS + SONG_API + HIDE;
