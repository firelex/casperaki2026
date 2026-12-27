-- The music library (docs/music-code.md): loops, rhythm strings, notes, chords, scales, settings, variation and
-- sections, written by the cart and played in exact time by the host part (src/music/host.ts) on a sound source
-- (the chip: src/music/chip.ts). The same file runs in Casperaki, the music studio (a copy guarded by a test there,
-- decision D10), where the host part is Casperaki's and the sound source is the studio: there a program becomes a
-- Casperaki song. The host says which sources it has (h_use); everything else here is the same in both places.
--
-- Lua decides which notes fall in which tick of which bar (960 ticks to a beat); it never holds times in samples or
-- seconds, which do not fit in the console's 16.16 numbers. The host turns bars and ticks into samples and the chip
-- starts each note on its exact sample.
--
-- Loops are generated a little ahead of what is heard (the look-ahead): each time the host is about to make more
-- sound it calls __music_tick(), and every loop runs (as a coroutine, so wait() works) until it reaches the point the
-- host asks for. Changes asked for while the music plays (mute, fades, tempo) take effect at the first bar that has
-- not been generated yet.
--
-- Live changes (Ctrl+Enter, docs/music-code.md section 2.11): the host compiles the changed program into this
-- machine and calls __music_update(). Its top-level code runs again with its calls to loop, tempo, arrange and so on
-- collected (staged) instead of acting, and its global variables kept aside; only when the whole top level ran
-- without an error does everything take effect together, at the next bar (or the boundary music.switch chose).
-- Loops that did not change are left alone; a changed loop switches at the start of its next cycle.
--
-- This file runs before prelude.lua removes the standard libraries, so it keeps what it needs as locals. Its own
-- names start with __music_ (hidden from the tutor like the prelude's).

local _cocreate, _coresume, _costatus, _yield, _corunning =
  coroutine.create, coroutine.resume, coroutine.status, coroutine.yield, coroutine.running
local _getinfo, _getupvalue, _setupvalue = debug.getinfo, debug.getupvalue, debug.setupvalue
local G = _ENV -- the cart's globals
local _ssub, _sbyte, _slower, _supper, _sfind, _sgsub =
  string.sub, string.byte, string.lower, string.upper, string.find, string.gsub
local _concat, _sort, _unpack = table.concat, table.sort, table.unpack
local _setmt, _getmt, _type, _tostr, _tonum, _pairs, _ipairs, _error, _pcall =
  setmetatable, getmetatable, type, tostring, tonum, pairs, ipairs, error, pcall
local _flr, _min, _max, _mid = flr, min, max, mid

-- The host part (src/music/host.ts), registered before this file runs.
local h_use, h_active, h_bpb, h_tempo, h_get_tempo, h_settings, h_loop, h_note, h_horizon, h_start, h_heard,
  h_since, h_fail, h_finish, h_channels, h_pattern_playing, h_counts, h_status, h_pick_seed =
  __music_use, __music_active, __music_bpb, __music_tempo, __music_get_tempo, __music_settings, __music_loop,
  __music_note, __music_horizon, __music_start, __music_heard, __music_since, __music_fail, __music_finish,
  __music_channels, __music_pattern_playing, __music_counts, __music_status, __music_pick_seed
__music_use, __music_active, __music_bpb, __music_tempo, __music_get_tempo, __music_settings, __music_loop,
  __music_note, __music_horizon, __music_start, __music_heard, __music_since, __music_fail, __music_finish,
  __music_channels, __music_pattern_playing, __music_counts, __music_status, __music_pick_seed =
  nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil
-- For live changes: where the sound is now, dropping a loop's waiting notes, the program's text, the result of a
-- change, and messages for the page.
local h_now, h_drop, h_source, h_live, h_notice = __music_now, __music_drop, __music_source, __music_live, __music_notice
__music_now, __music_drop, __music_source, __music_live, __music_notice = nil, nil, nil, nil, nil
local _pico8_music = music

local TICKS = 960          -- ticks to a beat: divides by 2, 3, 4, 5, 6, 8, 10, 12, 15, 16, 24, 32, 64
local MAX_CYCLE = 30720    -- 32 beats: the longest cycle (16.16 numbers end at 32767)
local MAX_BARS = 32767     -- bars, cycles and seeds are whole numbers below this

local function fail(msg) _error(msg, 0) end

local function q(s) return "'" .. _tostr(s) .. "'" end

-- The cart line that is running in coroutine co (or in the current one), for messages.
local function cart_line(co)
  for level = 0, 200 do
    local info
    if co then info = _getinfo(co, level, "Sl") else info = _getinfo(level, "Sl") end
    if not info then break end
    if info.source == "=cart" and info.currentline > 0 then return info.currentline end
  end
end

local function split_csv(s)
  local out, i = {}, 1
  if s == "" then return out end
  while true do
    local j = _sfind(s, ",", i, true)
    if not j then out[#out + 1] = _ssub(s, i) return out end
    out[#out + 1] = _ssub(s, i, j - 1)
    i = j + 1
  end
end

local function split_words(s)
  local out, i = {}, 1
  while true do
    local j = _sfind(s, " ", i, true)
    if not j then
      if i <= #s then out[#out + 1] = _ssub(s, i) end
      return out
    end
    if j > i then out[#out + 1] = _ssub(s, i, j - 1) end
    i = j + 1
  end
end

local function is_int(n) return _type(n) == "number" and n == _flr(n) end

-- Our own list helpers (a cart may define its own add or all).
local function each(t)
  local i = 0
  return function()
    i += 1
    return t[i]
  end
end
local function push(t, v) t[#t + 1] = v end

-- ---------------------------------------------------------------------------------------------------------------
-- State
-- ---------------------------------------------------------------------------------------------------------------

local M = {
  source = nil,      -- "chip" once chosen
  caps = nil,        -- what the source can do (see use_source)
  bpb = 4,           -- beats to a bar
  swing = 0,
  seed = nil,
  seed_set = false,
  strict = false,
  loops = {},        -- by name
  order = {},        -- in the order they were made
  next_id = 1,
  main_done = false, -- the cart's top-level code has finished
  asked = nil,       -- the first music line of the top level that only acts on loops (tempo, swing, ...), for the
                     -- message when the program makes none
  started = false,
  failed = false,
  finished = false,
  gen_bar = 1,       -- everything before (gen_bar, gen_tick) has been generated
  gen_tick = 0,
  current = nil,     -- the loop whose function is running
  solo = {},         -- timeline of { bar, name or false }
  arrangement = nil,
  reports = {},      -- lines for the music screen
  reported = {},     -- each report once
  settings_ids = {}, -- settings key -> id sent to the host
  next_settings = 1,
  -- Values that change at bars while the music plays (timelines of { bar, value }), over the values set at the top.
  swing_tl = {},
  seed_tl = {},
  arr_tl = {},       -- value false: no arrangement from that bar
  -- Live changes.
  stage = nil,       -- while a changed program's top level runs: what it asked for (see new_stage)
  top = { actions = "" }, -- what the top level last asked for (tempo, swing, seed, arrangement, channels, actions)
  uniq = 0,          -- for signatures that must never match
  fn_ids = _setmt({}, { __mode = "k" }), -- ids for functions that are not the cart's (in signatures)
  next_fn_id = 1,
}

local function bar_ticks() return M.bpb * TICKS end

-- A line for the music screen and printh, once. key: what makes two reports the same (default: the line itself).
local function report(line, key)
  key = key or line
  if M.reported[key] then return end
  M.reported[key] = true
  M.reports[#M.reports + 1] = line
  printh("music: " .. line)
end

-- A music line that only acts on loops was used (see __music_begin).
local function asked(what)
  if not M.asked then M.asked = what end
end

-- ---------------------------------------------------------------------------------------------------------------
-- Notes, chords, scales
-- ---------------------------------------------------------------------------------------------------------------

local LETTERS = { c = 0, d = 2, e = 4, f = 5, g = 7, a = 9, b = 11 }
local NAMES = { "c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b" }

-- MIDI number of a note name such as "c4", "f#3", "eb2" or "a-1" (c4 = 60, middle C), or nil if it is not one.
local function parse_note(w)
  local letter = LETTERS[_ssub(w, 1, 1)]
  if not letter then return nil end
  local i, acc = 2, 0
  local c = _ssub(w, 2, 2)
  if c == "#" or c == "s" then acc, i = 1, 3
  elseif c == "b" and #w > 2 then acc, i = -1, 3 end
  local oct = _ssub(w, i)
  if not _sfind(oct, "^%-?%d$") then return nil end
  return 12 * (_tonum(oct) + 1) + letter + acc
end

local function note_name(p)
  if not is_int(p) then return _tostr(p) end
  return NAMES[p % 12 + 1] .. _tostr(p \ 12 - 1)
end

local function to_pitch(n, what)
  if _type(n) == "number" then return n end
  if _type(n) ~= "string" then fail((what or "note") .. ": expected a note name such as \"c4\" or a number, got " .. _type(n)) end
  local p = parse_note(_slower(n))
  if not p then fail((what or "note") .. ": " .. q(n) .. " is not a note name; write a letter a-g, then # or b if you like, then the octave, as in c4, f#3 or eb2") end
  return p
end

function note(n) return to_pitch(n, "note") end

local CHORDS = {
  major = { 0, 4, 7 }, minor = { 0, 3, 7 }, ["7"] = { 0, 4, 7, 10 }, major7 = { 0, 4, 7, 11 },
  minor7 = { 0, 3, 7, 10 }, sus2 = { 0, 2, 7 }, sus4 = { 0, 5, 7 }, dim = { 0, 3, 6 }, aug = { 0, 4, 8 },
}
local CHORD_NAMES = "major, minor, 7, major7, minor7, sus2, sus4, dim, aug"

local SCALES = {
  major = { 0, 2, 4, 5, 7, 9, 11 }, minor = { 0, 2, 3, 5, 7, 8, 10 }, pentatonic = { 0, 2, 4, 7, 9 },
  ["minor pentatonic"] = { 0, 3, 5, 7, 10 }, blues = { 0, 3, 5, 6, 7, 10 }, dorian = { 0, 2, 3, 5, 7, 9, 10 },
  mixolydian = { 0, 2, 4, 5, 7, 9, 10 }, ["harmonic minor"] = { 0, 2, 3, 5, 7, 8, 11 },
  chromatic = { 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11 },
}
local SCALE_NAMES = "major, minor, pentatonic, minor pentatonic, blues, dorian, mixolydian, harmonic minor, chromatic"

function chord(root, name, inversion)
  local r = to_pitch(root, "chord")
  local shape = CHORDS[name]
  if not shape then fail("chord: " .. q(name) .. " is not a chord name; the chords are " .. CHORD_NAMES) end
  local out = {}
  for i = 1, #shape do out[i] = r + shape[i] end
  inversion = inversion or 0
  if not is_int(inversion) or inversion < 0 or inversion >= #shape then
    fail("chord: the inversion must be a whole number from 0 to " .. (#shape - 1) .. ", got " .. _tostr(inversion))
  end
  for _ = 1, inversion do
    local low = out[1]
    for i = 1, #out - 1 do out[i] = out[i + 1] end
    out[#out] = low + 12
  end
  return out
end

local function make_scale(root, name)
  local r = to_pitch(root, "scale")
  local steps = SCALES[name]
  if not steps then fail("scale: " .. q(name) .. " is not a scale name; the scales are " .. SCALE_NAMES) end
  local out = {}
  for i = 1, #steps do out[i] = r + steps[i] end
  return out
end
scale = make_scale

-- "a3 minor" -> the scale's notes (one octave), for the scale setting.
local function parse_scale_setting(s)
  if _type(s) ~= "string" then fail("scale: write the scale as a string with its first note and its name, as in \"a3 minor\"") end
  local sp = _sfind(s, " ", 1, true)
  if not sp then fail("scale: " .. q(s) .. " needs a first note and a name, as in \"a3 minor\"") end
  return make_scale(_ssub(s, 1, sp - 1), _ssub(s, sp + 1))
end

-- Step d of a scale (0 = its first note; 7 in a 7-note scale is the first note an octave up; -1 is one below).
local function scale_step(sc, d)
  local n = #sc
  return sc[d % n + 1] + 12 * (d \ n)
end

function up(notes, n)
  if _type(n) ~= "number" then fail("up: the second value must be a number of semitones, as in up(notes, 12)") end
  if _type(notes) == "table" then
    local out = {}
    for i = 1, #notes do out[i] = to_pitch(notes[i], "up") + n end
    return out
  end
  return to_pitch(notes, "up") + n
end

local ARP_MODES = "up, down, updown, downup"
local function arp_order(notes, mode)
  local sorted = {}
  for i = 1, #notes do sorted[i] = to_pitch(notes[i], "arp") end
  _sort(sorted)
  local out = {}
  if mode == "up" then
    out = sorted
  elseif mode == "down" then
    for i = #sorted, 1, -1 do out[#out + 1] = sorted[i] end
  elseif mode == "updown" then
    for i = 1, #sorted do out[#out + 1] = sorted[i] end
    for i = #sorted - 1, 2, -1 do out[#out + 1] = sorted[i] end
  elseif mode == "downup" then
    for i = #sorted, 1, -1 do out[#out + 1] = sorted[i] end
    for i = 2, #sorted - 1 do out[#out + 1] = sorted[i] end
  else
    fail("arp: " .. q(mode) .. " is not a way to play an arpeggio; the ways are " .. ARP_MODES)
  end
  return out
end

function arp(notes, mode)
  if _type(notes) ~= "table" or #notes == 0 then fail("arp: the first value must be a list of notes, such as chord(\"c4\", \"major\")") end
  return arp_order(notes, mode or "up")
end

-- ---------------------------------------------------------------------------------------------------------------
-- Randomness that can be repeated: one stream per loop and cycle, made from the seed, the loop's name and the cycle
-- number (xorshift on the 32 bits of a 16.16 number).
-- ---------------------------------------------------------------------------------------------------------------

local function mix32(x)
  x = x ^^ (x << 13)
  x = x ^^ (x >>> 17)
  x = x ^^ (x << 5)
  return x
end

local function name_hash(s)
  local h = 0x2c1b.3c6d
  for i = 1, #s do h = mix32(h ^^ _sbyte(s, i)) end
  return h
end

local function make_stream(seed, hash, cyc)
  local x = mix32(0x5bd1.e995 ^^ seed)
  x = mix32(x ^^ hash)
  x = mix32(mix32(x ^^ cyc))
  if x == 0 then x = 0x0.0001 end
  -- A number from 0 up to (not including) 1.
  return function()
    x = mix32(x)
    return x & 0x0.ffff
  end
end

local function in_loop(fname)
  local lp = M.current
  if not lp or _corunning() ~= lp.co then
    fail(fname .. " can only be used inside a loop's function, as in loop(\"drums\", function() ... end)")
  end
  return lp
end

function chance(p)
  local lp = in_loop("chance()")
  if _type(p) ~= "number" or p < 0 or p > 1 then fail("chance: the chance must be a number from 0 to 1, got " .. _tostr(p)) end
  return lp.rng() < p
end

function random(a, b)
  local lp = in_loop("random()")
  if not is_int(a) or not is_int(b) or b < a then fail("random(a, b): a and b must be whole numbers with a no bigger than b") end
  if b - a >= 32767 then fail("random(a, b): b - a must be below 32767") end
  return a + _flr(lp.rng() * (b - a + 1))
end

function pick(list)
  local lp = in_loop("pick()")
  if _type(list) ~= "table" or #list == 0 then fail("pick: give it a list with at least one thing in it") end
  return list[_flr(lp.rng() * #list) + 1]
end

-- seed(n) is with tempo and swing further down: like them, it can change while the music plays.

-- ---------------------------------------------------------------------------------------------------------------
-- Rhythm strings
-- ---------------------------------------------------------------------------------------------------------------

local DRUMS = {}
local DRUM_LIST = { "kick", "kick2", "snare", "snare2", "clap", "snap", "hat", "hat2", "openhat", "ride", "crash",
  "crash2", "shaker", "tom1", "tom2", "tom3" }
for i = 1, #DRUM_LIST do DRUMS[DRUM_LIST[i]] = true end

local SPECIAL = { ["["] = true, ["]"] = true, ["<"] = true, [">"] = true, ["("] = true, [")"] = true, [","] = true,
  ["*"] = true, ["?"] = true }
local SPACE = { [" "] = true, ["\t"] = true, ["\n"] = true }

local parsed = {} -- rhythm string -> tree (a string costs nothing after its first use)

local function parse_rhythm(src)
  local cached = parsed[src]
  if cached then return cached end
  local function err(msg) fail("rhythm string " .. q(src) .. ": " .. msg) end

  -- Tokens: brackets and marks one character each; words are runs of anything else.
  local toks, i, n = {}, 1, #src
  while i <= n do
    local c = _ssub(src, i, i)
    if SPACE[c] then
      i += 1
    elseif SPECIAL[c] then
      toks[#toks + 1] = { t = c, pos = i, e = i }
      i += 1
    else
      local j = i
      while j <= n do
        local d = _ssub(src, j, j)
        if SPACE[d] or SPECIAL[d] then break end
        j += 1
      end
      toks[#toks + 1] = { t = "word", v = _ssub(src, i, j - 1), pos = i, e = j - 1 }
      i = j
    end
  end
  toks[#toks + 1] = { t = "end", pos = n + 1, e = n + 1 }

  local k = 1
  local function attached() return toks[k].pos == toks[k - 1].e + 1 end
  local function at(t) return "the " .. t.t .. " at position " .. t.pos end

  local function word_node(t)
    local w = t.v
    if w == "." then return { t = "rest" } end
    if w == "_" then return { t = "hold", pos = t.pos } end
    if w == "~" then err("'~' at position " .. t.pos .. " is not a rest here; write . for a rest") end
    local accent, lw = false, _slower(w)
    if lw ~= w then
      if _supper(w) ~= w then
        err(q(w) .. " at position " .. t.pos .. " mixes capital and small letters; capitals mean louder (an accent), as in X or KICK")
      end
      accent, w = true, lw
    end
    if _sfind(w, "^%-?%d+$") then return { t = "num", n = _tonum(w), accent = accent, word = t.v, pos = t.pos } end
    if w == "x" then return { t = "x", accent = accent, word = t.v, pos = t.pos } end
    local p = parse_note(w)
    if p then return { t = "note", pitch = p, accent = accent, word = t.v, pos = t.pos } end
    if DRUMS[w] then return { t = "drum", name = w, accent = accent, word = t.v, pos = t.pos } end
    err(q(t.v) .. " at position " .. t.pos .. " is not a drum name, a note name, a number or x")
  end

  local seq
  local function number_after(mark)
    if toks[k].t ~= "word" or not attached() or not _sfind(toks[k].v, "^%d*%.?%d+$") then
      err("the " .. mark .. " at position " .. toks[k - 1].pos .. " must be followed straight away by a number")
    end
    local v = _tonum(toks[k].v)
    k += 1
    return v
  end

  local function atom()
    local t = toks[k]
    if t.t == "[" or t.t == "<" then
      k += 1
      local closer = t.t == "[" and "]" or ">"
      local steps = seq(closer, t)
      k += 1
      if #steps == 0 then err(at(t) .. " has nothing inside") end
      if t.t == "<" then
        for s in each(steps) do
          if s.node.t == "hold" then err("a _ cannot be one of the choices in the < > at position " .. t.pos) end
        end
        return { t = "alt", steps = steps }
      end
      return { t = "seq", steps = steps }
    elseif t.t == "word" then
      k += 1
      return word_node(t)
    end
    err(at(t) .. " must come after a note or a sound")
  end

  local function step()
    local first = toks[k]
    local node = atom()
    if toks[k].t == "," then
      if node.t ~= "note" and node.t ~= "num" and node.t ~= "drum" and node.t ~= "x" then
        err("only notes and sounds can be played together with , (at position " .. toks[k].pos .. ")")
      end
      local items = { node }
      while toks[k].t == "," do
        local comma = toks[k]
        k += 1
        if toks[k].t ~= "word" then err("after " .. at(comma) .. " there must be a note or a sound") end
        local w = word_node(toks[k])
        k += 1
        if w.t == "rest" or w.t == "hold" then err("a rest or _ cannot be played together with , (position " .. comma.pos .. ")") end
        items[#items + 1] = w
      end
      node = { t = "chord", items = items }
    end
    local st = { node = node, pos = first.pos }
    while true do
      local t = toks[k]
      if t.t == "*" then
        if not attached() then err(at(t) .. " must come straight after what it repeats, as in hat*8") end
        k += 1
        local r = number_after("*")
        if not is_int(r) or r < 1 or r > 64 then err("the * at position " .. t.pos .. " needs a whole number from 1 to 64") end
        if st.rep or st.euclid then err("a step can be repeated only once, with * or ( ), at position " .. t.pos) end
        st.rep = r
      elseif t.t == "(" then
        if not attached() then err(at(t) .. " must come straight after what it spreads, as in kick(3,8)") end
        k += 1
        local function num()
          if toks[k].t ~= "word" or not _sfind(toks[k].v, "^%d+$") then err("the ( ) at position " .. t.pos .. " needs whole numbers, as in kick(3,8)") end
          local v = _tonum(toks[k].v)
          k += 1
          return v
        end
        local hits = num()
        if toks[k].t ~= "," then err("the ( ) at position " .. t.pos .. " needs two numbers, hits and steps, as in kick(3,8)") end
        k += 1
        local steps = num()
        local rot = 0
        if toks[k].t == "," then
          k += 1
          rot = num()
        end
        if toks[k].t ~= ")" then err(at(t) .. " is never closed") end
        k += 1
        if steps < 1 or steps > 64 or hits > steps then err("in (" .. hits .. "," .. steps .. ") at position " .. t.pos .. " the steps must be 1 to 64 and the hits no more than the steps") end
        if st.rep or st.euclid then err("a step can be repeated only once, with * or ( ), at position " .. t.pos) end
        st.euclid = { hits, steps, rot }
      elseif t.t == "?" then
        if not attached() then err(at(t) .. " must come straight after what it may play, as in hat?") end
        k += 1
        st.prob = 0.5
        if toks[k].t == "word" and attached() and _sfind(toks[k].v, "^%d*%.?%d+$") then
          st.prob = _tonum(toks[k].v)
          k += 1
          if st.prob > 1 then err("the ? at position " .. t.pos .. " needs a chance from 0 to 1, as in hat?0.3") end
        end
      else
        break
      end
    end
    if (node.t == "rest" or node.t == "hold") and (st.rep or st.euclid or st.prob) then
      err("a rest or _ cannot be repeated or made a maybe (position " .. st.pos .. ")")
    end
    return st
  end

  seq = function(closer, open)
    local steps = {}
    while true do
      local t = toks[k]
      if t.t == "end" then
        if closer then err(at(open) .. " is never closed") end
        return steps
      end
      if t.t == closer then return steps end
      if t.t == "]" or t.t == ">" then err(at(t) .. " closes nothing") end
      if t.t == ")" then err(at(t) .. " has no ( before it") end
      local st = step()
      if st.node.t == "hold" and #steps == 0 then err("the _ at position " .. st.pos .. " has nothing before it to hold") end
      steps[#steps + 1] = st
    end
  end

  local steps = seq(nil, nil)
  if #steps == 0 then err("it is empty; write at least one step, as in \"kick . snare .\"") end
  local tree = { steps = steps }
  parsed[src] = tree
  return tree
end

-- A list of notes (from arp() or written out) as a rhythm: each entry one step.
local function list_tree(list, what)
  local steps = {}
  for i = 1, #list do
    local v = list[i]
    local node
    if _type(v) == "number" then
      node = { t = "num", n = v, word = _tostr(v) }
    elseif _type(v) == "string" then
      if v == "." then node = { t = "rest" }
      else
        local p = parse_note(_slower(v))
        if p then node = { t = "note", pitch = p, word = v }
        elseif DRUMS[v] then node = { t = "drum", name = v, word = v }
        else fail(what .. ": entry " .. i .. " of the list, " .. q(v) .. ", is not a note, a drum or \".\"") end
      end
    elseif _type(v) == "table" then
      local items = {}
      for j = 1, #v do items[j] = { t = "num", n = to_pitch(v[j], what), word = _tostr(v[j]) } end
      node = { t = "chord", items = items }
    else
      fail(what .. ": entry " .. i .. " of the list is " .. _type(v) .. "; use notes, numbers or \".\"")
    end
    steps[i] = { node = node }
  end
  if #steps == 0 then fail(what .. ": the list is empty") end
  return { steps = steps }
end

-- Every word in a tree (all choices of < >), for checking a loop before it plays.
local function each_word(steps, f)
  for st in each(steps) do
    local nd = st.node
    if nd.t == "seq" or nd.t == "alt" then each_word(nd.steps, f)
    elseif nd.t == "chord" then for it in each(nd.items) do f(it) end
    elseif nd.t ~= "rest" and nd.t ~= "hold" then f(nd) end
  end
end

-- Turn a tree into events over [s, s+len) ticks for one cycle. ctx: cycle number and random stream.
local expand_step
local function expand_steps(steps, s, len, ctx, out)
  local n = #steps
  if len < n then fail("a rhythm string has steps shorter than one tick (1/960 of a beat); use fewer steps") end
  local qn, r = len \ n, len % n
  local held = nil
  for i = 1, n do
    local a = s + qn * (i - 1) + (r * (i - 1)) \ n
    local b = s + qn * i + (r * i) \ n
    local st = steps[i]
    if st.node.t == "hold" then
      if held then for ev in each(held) do ev.len += b - a end end
    else
      local mark = #out
      expand_step(st, a, b - a, ctx, out)
      held = {}
      for j = mark + 1, #out do
        if out[j].start + out[j].len == b then held[#held + 1] = out[j] end
      end
    end
  end
end

local function play_node(nd, s, len, ctx, out)
  local t = nd.t
  if t == "rest" then return end
  if t == "seq" then return expand_steps(nd.steps, s, len, ctx, out) end
  if t == "alt" then return expand_step(nd.steps[ctx.cycle % #nd.steps + 1], s, len, ctx, out) end
  out[#out + 1] = { start = s, len = len, node = nd }
end

expand_step = function(st, s, len, ctx, out)
  local function one(a, l)
    if st.prob and ctx.rng() >= st.prob then return end
    play_node(st.node, a, l, ctx, out)
  end
  if st.rep or st.euclid then
    local parts = st.rep or st.euclid[2]
    if len < parts then fail("a rhythm string has steps shorter than one tick (1/960 of a beat); use fewer steps") end
    local qn, r = len \ parts, len % parts
    for j = 0, parts - 1 do
      local a = s + qn * j + (r * j) \ parts
      local b = s + qn * (j + 1) + (r * (j + 1)) \ parts
      local play = true
      if st.euclid then
        local hits, steps, rot = st.euclid[1], st.euclid[2], st.euclid[3]
        play = (((j + rot) % steps) * hits) % steps < hits
      end
      if play then one(a, b - a) end
    end
  else
    one(s, len)
  end
end

local function expand(tree, len, ctx)
  local out = {}
  expand_steps(tree.steps, 0, len, ctx, out)
  -- Events come out in time order already, except that holds only lengthen them.
  return out
end

-- ---------------------------------------------------------------------------------------------------------------
-- The sound source and settings
-- ---------------------------------------------------------------------------------------------------------------

-- The two sound sources, as the library speaks of them. A host has one or both (h_use says which).
local SOURCES = {
  chip = { label = "the chip", other = "studio",
    suggest = "a chip sound such as bass, lead or chip.square" },
  studio = { label = "the studio", other = "chip",
    suggest = "a studio sound such as bass, lead or a sound from the studio's library, as in \"studio.Shiny Grand Piano\"" },
}

-- Choose the sound source (nil: the host's own, the chip in the console and the studio in Casperaki). The host gives
-- the source's name and what it can do, or nil and the reason it cannot play that source here.
local function use_source(name)
  local got, names, drums, honoured, stepped, impossible, lowest, highest, channels, noise = h_use(name)
  if got == nil then fail(names) end
  local src = SOURCES[got]
  if not src then fail("internal: the host chose the unknown sound source " .. q(got)) end
  local caps = { ids = {}, kind = {}, list = split_csv(names), drums = {}, honoured = {}, stepped = {}, impossible = {},
    lowest = lowest, highest = highest, channels = channels, instruments = {}, common = {}, waves = {}, kits = {},
    noise = {}, label = src.label, other = src.other, suggest = src.suggest }
  for s in each(split_csv(noise)) do caps.noise[s] = true end
  for i, s in _ipairs(caps.list) do caps.ids[s] = i - 1 end
  for d in each(split_csv(drums)) do caps.drums[d] = true end
  for s in each(caps.list) do
    if caps.drums[s] then caps.kind[s] = "drum"
    elseif _ssub(s, 1, 8) == "chip.sfx" then caps.kind[s] = "sfx"
    elseif _ssub(s, 1, 5) == "chip." then caps.kind[s] = "wave" caps.waves[#caps.waves + 1] = s
    elseif _ssub(s, 1, 11) == "studio.kit." then caps.kind[s] = "kit" caps.kits[#caps.kits + 1] = s
    else
      caps.kind[s] = "instrument"
      caps.instruments[#caps.instruments + 1] = s
      if not _sfind(s, ".", 1, true) then caps.common[#caps.common + 1] = s end
    end
  end
  for s in each(split_csv(honoured)) do caps.honoured[s] = true end
  for s in each(split_csv(stepped)) do
    local c = _sfind(s, ":", 1, true)
    caps.stepped[_ssub(s, 1, c - 1)] = _tonum(_ssub(s, c + 1))
  end
  for s in each(split_csv(impossible)) do caps.impossible[s] = true end
  M.source, M.caps = got, caps
end

local function ensure_source()
  if not M.source then use_source(nil) end
end

local WAVE_FX = { none = 0, slide = 1, vibrato = 2, drop = 3, fade_in = 4, fade_out = 5 }
local WAVE_FX_NAMES = "none, slide, vibrato, drop, fade_in, fade_out"

-- Settings: which ones exist, and which belong to the whole loop only.
local NOTE_KEYS = { sound = true, volume = true, length = true, attack = true, release = true, wave_fx = true,
  detune = true, buzz = true, noiz = true, reverb = true, channel = true, pan = true, cutoff = true, echo = true,
  chorus = true, echo_time = true }
local LOOP_KEYS = { bars = true, from_bar = true, until_bar = true, start = true, scale = true, arp = true,
  arp_speed = true, note = true, switch = true }
-- Settings that can sweep, and the range of each (also for plain values).
local SWEEPABLE = { volume = true, reverb = true, pan = true, cutoff = true, echo = true, chorus = true }
local RANGES = { volume = { 0, 1 }, reverb = { 0, 1 }, pan = { -1, 1 }, cutoff = { 20, 20000 }, echo = { 0, 1 },
  chorus = { 0, 1 } }
local ALL_KEYS = "sound, volume, length, attack, release, reverb, wave_fx, detune, buzz, noiz, channel, bars, "
  .. "from_bar, until_bar, start, switch, scale, arp, arp_speed, note (and pan, cutoff, echo, chorus, echo_time for the studio)"

-- Why a setting cannot be used with a source (the settings its host lists as impossible).
local SOURCE_WORDS = {
  chip = {
    pan = "the chip is mono: pan cannot be used with music.use(\"chip\"); remove pan",
    cutoff = "the chip has no filter: cutoff cannot be used with music.use(\"chip\"); remove cutoff",
    echo = "the chip has no echo: echo cannot be used with music.use(\"chip\"); remove echo",
    chorus = "the chip has no chorus: chorus cannot be used with music.use(\"chip\"); remove chorus",
    echo_time = "the chip has no echo: echo_time cannot be used with music.use(\"chip\"); remove echo_time",
  },
  studio = {
    wave_fx = "wave_fx is one of the chip's note effects: it cannot be used with music.use(\"studio\"); remove wave_fx",
    detune = "detune is one of the chip's filters: it cannot be used with music.use(\"studio\"); remove detune",
    buzz = "buzz is one of the chip's filters: it cannot be used with music.use(\"studio\"); remove buzz",
    noiz = "noiz is one of the chip's filters: it cannot be used with music.use(\"studio\"); remove noiz",
    channel = "the studio has no channels to choose (every loop plays on its own track); remove channel",
  },
}

local SWEEP = {}

function sweep(from, to, bars)
  if _type(from) ~= "number" or _type(to) ~= "number" then fail("sweep(from, to, bars): from and to must be numbers") end
  if not is_int(bars) or bars < 1 or bars > MAX_BARS then fail("sweep(from, to, bars): bars must be a whole number of bars, 1 or more") end
  return _setmt({ from = from, to = to, bars = bars }, SWEEP)
end

local function is_sweep(v) return _type(v) == "table" and _getmt(v) == SWEEP end

local function check_range(key, v, lo, hi, who)
  if _type(v) ~= "number" or v < lo or v > hi then
    fail(who .. ": " .. key .. " must be a number from " .. lo .. " to " .. hi .. ", got " .. _tostr(v))
  end
end

local function check_beats(key, v, who, allow_zero)
  if _type(v) ~= "number" or v < 0 or (v == 0 and not allow_zero) or v > 32 then
    fail(who .. ": " .. key .. " is in beats and must be " .. (allow_zero and "from 0" or "more than 0") .. " up to 32, got " .. _tostr(v))
  end
end

-- The words of a sound name, in small letters ("studio.Shiny Grand Piano" -> shiny, grand, piano).
local function name_words(s)
  local out, w = {}, ""
  s = _slower(s)
  for i = 1, #s + 1 do
    local c = _ssub(s, i, i)
    if c == "" or c == " " or c == "." or c == "-" or c == "_" then
      if #w > 1 and w ~= "studio" and w ~= "kit" then out[w] = true end
      w = ""
    else
      w = w .. c
    end
  end
  return out
end

-- Studio sounds whose names share a word with s (at most 12), for the message about a name the studio does not have.
local function similar_sounds(s, list)
  local want, out = name_words(s), {}
  for n in each(list) do
    for w in _pairs(name_words(n)) do
      if want[w] then out[#out + 1] = n break end
    end
    if #out == 12 then break end
  end
  return out
end

local function unknown_studio_sound(s, who)
  local caps = M.caps
  if _ssub(s, 1, 11) == "studio.kit." then
    fail(who .. ": " .. q(s) .. " is not a drum kit the studio has; its kits are " .. _concat(caps.kits, ", "))
  end
  local near = similar_sounds(s, caps.instruments)
  local tail = "; music.sounds(\"library\") prints every sound the studio has"
  if #near > 0 then
    fail(who .. ": " .. q(s) .. " is not a sound the studio has. Sounds with a word in common: " .. _concat(near, ", ") .. tail)
  end
  fail(who .. ": " .. q(s) .. " is not a sound the studio has; its own sounds are " .. _concat(caps.common, ", ") ..
    ", the drums " .. _concat(DRUM_LIST, ", ") .. ", the kits " .. _concat(caps.kits, ", ") .. tail)
end

local function check_sound(s, who)
  if _type(s) ~= "string" then fail(who .. ": sound must be a name in quotes, such as \"bass\"") end
  local caps = M.caps
  if _ssub(s, 1, #caps.other + 1) == caps.other .. "." then
    fail(who .. ": " .. q(s) .. " is a " .. caps.other .. " sound, and the music is playing on " .. caps.label .. "; use " .. caps.suggest)
  end
  if caps.ids[s] == nil then
    if M.source == "studio" then unknown_studio_sound(s, who) end
    if _ssub(s, 1, 8) == "chip.sfx" then fail(who .. ": " .. q(s) .. ": the chip has sound effects chip.sfx0 to chip.sfx63") end
    fail(who .. ": " .. q(s) .. " is not a sound the chip has; its sounds are " .. _concat(caps.instruments, ", ") ..
      ", the drums " .. _concat(DRUM_LIST, ", ") .. ", the waves " .. _concat(caps.waves, ", ") .. " and chip.sfx0 to chip.sfx63")
  end
end

-- Check a settings table; returns a copy. is_loop: the settings of a whole loop (more keys allowed).
local function check_settings(t, who, is_loop)
  if t == nil then return {} end
  if _type(t) ~= "table" then fail(who .. ": the settings must be a table in { }, such as { volume = 0.5 }") end
  local caps, out = M.caps, {}
  for key, v in _pairs(t) do
    if not NOTE_KEYS[key] and not LOOP_KEYS[key] then
      fail(who .. ": " .. q(key) .. " is not a setting; the settings are " .. ALL_KEYS)
    end
    if LOOP_KEYS[key] and not is_loop then fail(who .. ": " .. key .. " is a setting of the whole loop, not of one note") end
    if caps.impossible[key] then
      local words = SOURCE_WORDS[M.source][key]
      if not words then fail("internal: no words for why " .. key .. " cannot be used with " .. caps.label) end
      fail(who .. ": " .. words)
    end
    if is_sweep(v) then
      if not SWEEPABLE[key] then fail(who .. ": " .. key .. " cannot sweep; sweep works for volume, reverb, pan, cutoff, echo and chorus") end
      if not is_loop then fail(who .. ": a sweep belongs on the loop's settings, where it can change over bars") end
      check_range(key, v.from, RANGES[key][1], RANGES[key][2], who)
      check_range(key, v.to, RANGES[key][1], RANGES[key][2], who)
    elseif key == "sound" then check_sound(v, who)
    elseif RANGES[key] then check_range(key, v, RANGES[key][1], RANGES[key][2], who)
    elseif key == "echo_time" then check_beats(key, v, who, false)
    elseif key == "length" then check_beats(key, v, who, false)
    elseif key == "attack" or key == "release" then check_beats(key, v, who, true)
    elseif key == "wave_fx" then
      if WAVE_FX[v] == nil then
        if v == "arp_fast" or v == "arp_slow" then fail(who .. ": for arpeggios use the arp setting, as in { arp = \"up\" }") end
        fail(who .. ": wave_fx " .. q(v) .. " is not a note effect; the effects are " .. WAVE_FX_NAMES)
      end
    elseif key == "detune" then
      if v ~= 0 and v ~= 1 and v ~= 2 then fail(who .. ": detune must be 0, 1 or 2, got " .. _tostr(v)) end
    elseif key == "buzz" or key == "noiz" then
      if _type(v) ~= "boolean" then fail(who .. ": " .. key .. " must be true or false") end
    elseif key == "channel" then
      if not is_int(v) or v < 0 or v > 3 then fail(who .. ": channel must be 0, 1, 2 or 3 (as in sfx), got " .. _tostr(v)) end
    elseif key == "bars" then
      if not is_int(v) or v < 1 or v * M.bpb > 32 then fail(who .. ": bars must be a whole number from 1 to " .. (32 \ M.bpb) .. " (a cycle can be at most 32 beats)") end
    elseif key == "from_bar" or key == "until_bar" then
      if not is_int(v) or v < 1 or v > MAX_BARS then fail(who .. ": " .. key .. " must be a bar number, 1 or more") end
    elseif key == "start" then
      if v ~= "bar" then fail(who .. ": start can only be \"bar\" (start at the very next bar)") end
    elseif key == "switch" then
      if v ~= "bar" then fail(who .. ": switch can only be \"bar\" (in a live change, jump into the new version at the next bar instead of waiting for the end of the loop's turn)") end
    elseif key == "scale" then
      out.scale_notes = parse_scale_setting(v)
    elseif key == "arp" then
      arp_order({ 60 }, v)
    elseif key == "arp_speed" then
      if not is_int(v) or v < 1 or v > 64 or TICKS % v ~= 0 then fail(who .. ": arp_speed is notes a beat and must divide 960, such as 2, 3, 4, 6 or 8") end
    elseif key == "note" then
      to_pitch(v, who)
    end
    out[key] = v
  end
  if out.sound and caps.kind[out.sound] == "sfx" then
    for k in each({ "wave_fx", "detune", "buzz", "noiz", "reverb" }) do
      if out[k] ~= nil then fail(who .. ": " .. out.sound .. " plays with the waves and filters of its own sound effect; change them in the sound editor instead of " .. k) end
    end
  end
  if out.from_bar and out.until_bar and out.until_bar < out.from_bar then fail(who .. ": until_bar comes before from_bar") end
  return out
end

-- noiz only changes the noise wave: on any other sound it would do nothing, so it is refused there.
local function check_noiz(s, def, ns, name, who)
  if M.caps.noise[s] then return end
  local v = ns and ns.noiz
  if v == nil then v = def.settings.noiz end
  if v == nil then return end
  local noisy = {}
  for n in each(M.caps.list) do
    if M.caps.noise[n] then push(noisy, n) end
  end
  fail(who .. ": noiz only changes sounds made with the noise wave, and " .. q(s) .. " in loop " .. q(name) ..
    " is not one, so noiz would do nothing there; noiz works on " .. _concat(noisy, ", ") ..
    " (give it to a loop of those only, or to one hit, as in hit(\"snare\", { noiz = true }))")
end

-- A stepped setting (the chip's reverb has 2 steps): the step to use, reported when it is not exact.
-- The values a stepped setting has, as in "0, 0.5 or 1".
local function step_values(steps)
  local out = {}
  for i = 0, steps do out[#out + 1] = _tostr(i / steps) end
  return _concat(out, ", ", 1, steps) .. " or " .. out[steps + 1]
end

-- A stepped setting (the chip's reverb has 2 steps): the step to use. A value that is not one of the steps is
-- reported once per loop and setting (a sweep passes through many), or is an error with music.strict().
local function stepped_value(key, v, lp, is_sweep)
  local steps = M.caps.stepped[key]
  local st = _flr(v * steps + 0.5)
  if st / steps ~= v then
    local values = step_values(steps)
    if M.strict then
      fail(M.source .. ": " .. key .. " " .. _tostr(v) .. " in " .. q(lp.name) .. " would be rounded to " .. _tostr(st / steps) ..
        " (music.strict() is on: the " .. M.source .. "'s " .. key .. " can only be " .. values .. ")")
    end
    local line = M.source .. ": " .. key .. " in " .. q(lp.name) .. " is rounded to " .. values
    if is_sweep then line = line .. ", so its sweep jumps between them"
    else line = line .. " (" .. _tostr(v) .. " plays as " .. _tostr(st / steps) .. ")" end
    report(line, "stepped|" .. lp.name .. "|" .. key)
  end
  return st
end

-- ---------------------------------------------------------------------------------------------------------------
-- Timelines: values that change at bars (mute, solo, and swing, seed and arrangement while the music plays)
-- ---------------------------------------------------------------------------------------------------------------

local function timeline_set(tl, bar, v)
  local last = tl[#tl]
  if last and last[1] == bar then last[2] = v return end
  tl[#tl + 1] = { bar, v }
  -- Bars before the generated point are never asked about again: keep only the last of them.
  while #tl > 2 and tl[2][1] <= M.gen_bar - 1 do
    for i = 1, #tl - 1 do tl[i] = tl[i + 1] end
    tl[#tl] = nil
  end
end

local function timeline_at(tl, bar, default)
  for i = #tl, 1, -1 do
    if tl[i][1] <= bar then return tl[i][2] end
  end
  return default
end

-- The first bar that has not been generated: where a change asked for now takes effect.
local function next_bar()
  if not M.started then return 1 end
  if M.gen_tick == 0 then return M.gen_bar end
  return M.gen_bar + 1
end

-- The arrangement at a bar (nil: none).
local function arr_at(bar)
  local ar = timeline_at(M.arr_tl, bar, M.arrangement)
  if ar == false then return nil end
  return ar
end

-- ---------------------------------------------------------------------------------------------------------------
-- Loops
-- ---------------------------------------------------------------------------------------------------------------

-- The settings of a note, sent to the host once and then named by number. The first eight are the chip's; pan,
-- cutoff, echo, chorus, echo_time and the drum kit are the studio's (the chip's host does not read them).
local function settings_id(rec)
  local key = _tostr(rec.fx) .. "|" .. _tostr(rec.detune) .. "|" .. _tostr(rec.buzz) .. "|" .. _tostr(rec.noiz) .. "|" ..
    _tostr(rec.reverb) .. "|" .. _tostr(rec.attack) .. "|" .. _tostr(rec.release) .. "|" .. _tostr(rec.channel) .. "|" ..
    _tostr(rec.pan) .. "|" .. _tostr(rec.cutoff) .. "|" .. _tostr(rec.echo) .. "|" .. _tostr(rec.chorus) .. "|" ..
    _tostr(rec.echo_time) .. "|" .. _tostr(rec.kit)
  local id = M.settings_ids[key]
  if id then return id end
  id = M.next_settings
  M.next_settings += 1
  M.settings_ids[key] = id
  h_settings(id, rec.fx, rec.detune, rec.buzz, rec.noiz, rec.reverb, rec.attack, rec.release, rec.channel,
    rec.pan, rec.cutoff, rec.echo, rec.chorus, rec.echo_time, rec.kit)
  return id
end

-- A setting's value at a place in the music (sweeps change over bars from the loop's first cycle).
local function value_at(v, lp, p)
  if not is_sweep(v) then return v end
  local f = _mid(0, (p - lp.first_bar) / v.bars, 1)
  return v.from + (v.to - v.from) * f
end

local function pick_setting(key, ns, lp)
  local v = ns and ns[key]
  if v == nil then v = lp.def.settings[key] end
  return v
end

-- 0 when the loop is silent at this place, else how loud (fades).
local function audible(lp, bar, p)
  local s = lp.def.settings
  if s.from_bar and bar < s.from_bar then return 0 end
  if s.until_bar and bar > s.until_bar then return 0 end
  if lp.stop_bar and bar >= lp.stop_bar then return 0 end
  if timeline_at(lp.mute, bar, false) then return 0 end
  local solo = timeline_at(M.solo, bar, false)
  if solo and solo ~= lp.name then return 0 end
  local gain = 1
  local ar = arr_at(bar)
  if ar then
    local b = bar
    if ar.rep then b = (bar - 1) % ar.total + 1 end
    local sec
    for x in each(ar.sections) do
      if b >= x.start and b < x.start + x.bars then sec = x break end
    end
    if not sec or not sec.loops[lp.name] then return 0 end
    local pp = p - (bar - b)
    if sec.fade_in then gain *= _mid(0, (pp - sec.start) / sec.fade_in, 1) end
    if sec.fade_out then gain *= _mid(0, (sec.start + sec.bars - pp) / sec.fade_out, 1) end
  end
  local f = lp.fade
  if f then gain *= f.from + (f.to - f.from) * _mid(0, (p - f.start) / f.bars, 1) end
  return gain
end

-- Hand one note to the host. tick counts from the start of the loop's current cycle.
local function emit(lp, tick, sound, pitch, volume, len, ns)
  local bt = bar_ticks()
  local bar = lp.cycle_bar + tick \ bt
  local tib = tick % bt
  local sw = timeline_at(M.swing_tl, bar, M.swing)
  if sw > 0 and tib % TICKS == TICKS / 2 then tib += _flr(sw * TICKS / 2 + 0.5) end
  -- A loop that jumped into the middle of a cycle (a live change) plays only from where it jumped in.
  local sk = lp.skip
  if sk and (bar < sk[1] or (bar == sk[1] and tib < sk[2])) then return end
  local p = bar + tib / bt
  local gain = audible(lp, bar, p)
  if gain <= 0 then return end
  local caps = M.caps
  local kind = caps.kind[sound]
  if pitch then
    if pitch < caps.lowest then fail(caps.label .. "'s lowest note is " .. note_name(caps.lowest) .. "; " .. note_name(pitch) .. " in loop " .. q(lp.name) .. " is too low") end
    if pitch > caps.highest then fail(caps.label .. "'s highest note is " .. note_name(caps.highest) .. "; " .. note_name(pitch) .. " in loop " .. q(lp.name) .. " is too high") end
  end
  local rec = {}
  local fx = pick_setting("wave_fx", ns, lp)
  if fx ~= nil then rec.fx = WAVE_FX[fx] end
  rec.detune = pick_setting("detune", ns, lp)
  rec.buzz = pick_setting("buzz", ns, lp)
  rec.noiz = pick_setting("noiz", ns, lp)
  local rv = pick_setting("reverb", ns, lp)
  if rv ~= nil then
    local v = value_at(rv, lp, p)
    -- Stepped only where the source has steps (the chip's two reverbs); the studio's reverb is a level.
    if caps.stepped.reverb then v = stepped_value("reverb", v, lp, is_sweep(rv)) end
    rec.reverb = v
  end
  rec.attack = pick_setting("attack", ns, lp)
  rec.release = pick_setting("release", ns, lp)
  rec.channel = pick_setting("channel", ns, lp)
  for k in each({ "pan", "cutoff", "echo", "chorus" }) do
    local v = pick_setting(k, ns, lp)
    if v ~= nil then rec[k] = value_at(v, lp, p) end
  end
  rec.echo_time = pick_setting("echo_time", ns, lp)
  local own = pick_setting("sound", ns, lp)
  if kind == "drum" and own and caps.kind[own] == "kit" then rec.kit = caps.ids[own] end
  if kind == "sfx" then rec.fx, rec.detune, rec.buzz, rec.noiz, rec.reverb = nil, nil, nil, nil, nil end
  local vol = value_at(pick_setting("volume", ns, lp) or 1, lp, p)
  h_note(lp.id, bar, tib, caps.ids[sound], pitch, vol * volume * gain, len, settings_id(rec))
end

-- Play notes now (at the loop's cursor). pitches: a list (a chord) or nil for a drum. With the arp setting, a chord
-- is played one note after another.
local function emit_notes(lp, tick, sound, pitches, volume, len, ns)
  local arpm = lp.def.settings.arp
  if pitches and #pitches > 1 and arpm then
    local order = arp_order(pitches, arpm)
    local step = TICKS \ (lp.def.settings.arp_speed or 4)
    local t, i = 0, 0
    while t < len do
      emit(lp, tick + t, sound, order[i % #order + 1], volume, _min(step, len - t), ns)
      t += step
      i += 1
    end
    return
  end
  if pitches then
    for p in each(pitches) do emit(lp, tick, sound, p, volume, len, ns) end
  else
    emit(lp, tick, sound, nil, volume, len, ns)
  end
end

local function to_ticks(beats, who)
  if _type(beats) ~= "number" or beats < 0 then fail(who .. ": the number of beats must be 0 or more, got " .. _tostr(beats)) end
  if beats > 32 then fail(who .. ": " .. _tostr(beats) .. " beats is longer than a cycle can be (32 beats)") end
  return _flr(beats * TICKS + 0.5)
end

-- Notes played with play() or hit() and no length last until the next wait.
local function flush_pending(lp, len)
  for pn in each(lp.pending) do emit_notes(lp, pn.tick, pn.sound, pn.pitches, pn.volume, len, pn.ns) end
  lp.pending = {}
end

local function advance(lp, ticks)
  if ticks > 0 then flush_pending(lp, ticks) end
  -- (written so that nothing goes past 32767, where 16.16 numbers wrap round)
  if ticks > MAX_CYCLE - lp.cursor then
    fail("loop " .. q(lp.name) .. " waited more than 32 beats in one cycle; a cycle can be at most 32 beats, so make it shorter (or use arrange for long music)")
  end
  lp.cursor += ticks
  lp.waited = true
  _yield()
end

function wait(beats)
  local lp = in_loop("wait()")
  advance(lp, to_ticks(beats, "wait"))
end

-- What a word of a rhythm string plays in this loop: sound name and pitch (nil for drums).
local resolve_word
local function resolve(nd, def, name, ns, who)
  local s, p = resolve_word(nd, def, name, ns, who)
  check_noiz(s, def, ns, name, who)
  return s, p
end

resolve_word = function(nd, def, name, ns, who)
  local s = (ns and ns.sound) or def.settings.sound
  local caps = M.caps
  if nd.t == "drum" then
    if not caps.drums[nd.name] then fail(who .. ": " .. caps.label .. " has no drum " .. q(nd.name)) end
    return nd.name, nil
  end
  if nd.t == "x" then
    if not s then fail(who .. ": x plays the loop's own sound, so the loop needs one, as in { sound = \"kick\" }") end
    if caps.kind[s] == "drum" then return s, nil end
    if caps.kind[s] == "kit" then fail(who .. ": x plays the loop's own sound, but " .. q(s) .. " is a whole drum kit; write the drums by name, as in \"kick . snare .\"") end
    local n = def.settings.note
    if n == nil then fail(who .. ": x with the sound " .. q(s) .. " needs a note to play, as in { sound = \"" .. s .. "\", note = \"c4\" }") end
    return s, to_pitch(n, who)
  end
  if not s then fail(who .. ": loop " .. q(name) .. " plays notes, so it needs a sound, as in { sound = \"lead\" }") end
  if caps.kind[s] == "drum" then fail(who .. ": loop " .. q(name) .. " has the drum " .. q(s) .. " as its sound, but plays the note " .. _tostr(nd.word)) end
  if caps.kind[s] == "kit" then fail(who .. ": loop " .. q(name) .. " has the drum kit " .. q(s) .. " as its sound, but plays the note " .. _tostr(nd.word) .. "; a kit plays drums, as in \"kick . snare .\"") end
  if nd.t == "note" then return s, nd.pitch end
  local sc = def.settings.scale_notes
  if sc then return s, scale_step(sc, nd.n) end
  return s, nd.n
end

local function check_pitch(p, word, name, who)
  local caps = M.caps
  if p < caps.lowest then fail(who .. ": " .. caps.label .. "'s lowest note is " .. note_name(caps.lowest) .. "; " .. _tostr(word) .. " in loop " .. q(name) .. " is too low") end
  if p > caps.highest then fail(who .. ": " .. caps.label .. "'s highest note is " .. note_name(caps.highest) .. "; " .. _tostr(word) .. " in loop " .. q(name) .. " is too high") end
end

-- Check every word of a tree against the loop (sounds, notes in range), so mistakes stop the program at once.
local function check_tree(tree, def, name, ns, who)
  each_word(tree.steps, function(nd)
    local s, p = resolve(nd, def, name, ns, who)
    if p then check_pitch(p, nd.word, name, who) end
  end)
end

-- Play a tree's events over len ticks from the loop's cursor, then move the cursor to the end.
local function play_tree(lp, tree, len, ns)
  local events = expand(tree, len, lp)
  local base = lp.cursor
  local length = ns and ns.length or lp.def.settings.length
  for ev in each(events) do
    local at = base + ev.start
    if at > lp.cursor then advance(lp, at - lp.cursor) end
    local len_ticks = length and to_ticks(length, "length") or ev.len
    local nd = ev.node
    local accent = 1
    if nd.t == "chord" then
      -- Notes of a chord share one event; drums in a chord each play their own sound.
      local groups, order = {}, {}
      for it in each(nd.items) do
        local s, p = resolve(it, lp.def, lp.name, ns, "rhythm string")
        if it.accent then accent = 1.4 end
        if not groups[s] then groups[s] = {} order[#order + 1] = s end
        if p then push(groups[s], p) end
      end
      for s in each(order) do
        local ps = groups[s]
        emit_notes(lp, at, s, #ps > 0 and ps or nil, accent, len_ticks, ns)
      end
    else
      local s, p = resolve(nd, lp.def, lp.name, ns, "rhythm string")
      if nd.accent then accent = 1.4 end
      emit_notes(lp, at, s, p and { p } or nil, accent, len_ticks, ns)
    end
  end
  local finish = base + len
  if finish > lp.cursor then advance(lp, finish - lp.cursor) end
end

local function string_body(lp)
  return function()
    play_tree(lp, lp.def.tree, lp.def.bars * bar_ticks(), nil)
  end
end

function play(what, settings)
  local lp = in_loop("play()")
  local ns = check_settings(settings, "play", false)
  local s = ns.sound or lp.def.settings.sound
  if not s then fail("play: loop " .. q(lp.name) .. " needs a sound to play notes with, as in { sound = \"lead\" }") end
  if M.caps.kind[s] == "drum" then fail("play: " .. q(s) .. " is a drum; use hit(\"" .. s .. "\") for drums") end
  if M.caps.kind[s] == "kit" then fail("play: " .. q(s) .. " is a drum kit; use hit(\"kick\") and the other drum names for its drums") end
  check_noiz(s, lp.def, ns, lp.name, "play")
  local list = _type(what) == "table" and what or { what }
  if #list == 0 then fail("play: the list of notes is empty") end
  local pitches = {}
  for i = 1, #list do
    local v = list[i]
    if _type(v) == "string" and DRUMS[v] then fail("play: " .. q(v) .. " is a drum; use hit(\"" .. v .. "\") for drums") end
    local p = to_pitch(v, "play")
    if _type(v) == "number" and lp.def.settings.scale_notes then
      if not is_int(v) then fail("play: with a scale, numbers are steps of the scale and must be whole numbers") end
      p = scale_step(lp.def.settings.scale_notes, v)
    end
    check_pitch(p, v, lp.name, "play")
    pitches[i] = p
  end
  local vol = 1
  if ns.length then
    emit_notes(lp, lp.cursor, s, pitches, vol, to_ticks(ns.length, "length"), ns)
  else
    push(lp.pending, { tick = lp.cursor, sound = s, pitches = pitches, volume = vol, ns = ns })
  end
end

function hit(drum, settings)
  local lp = in_loop("hit()")
  local ns = check_settings(settings, "hit", false)
  if ns.sound then fail("hit: hit plays the drum you name, so leave sound out of its settings") end
  local s = drum
  if drum == "x" then
    s = lp.def.settings.sound
    if M.caps.kind[s] == "kit" then fail("hit: x plays the loop's own sound, but " .. q(s) .. " is a whole drum kit; name the drum, as in hit(\"kick\")") end
  end
  if _type(s) ~= "string" or M.caps.kind[s] ~= "drum" then
    fail("hit: " .. q(drum) .. " is not a drum; the drums are " .. _concat(DRUM_LIST, ", ") .. " (use play() for notes)")
  end
  check_noiz(s, lp.def, ns, lp.name, "hit")
  if ns.length then
    emit_notes(lp, lp.cursor, s, nil, 1, to_ticks(ns.length, "length"), ns)
  else
    push(lp.pending, { tick = lp.cursor, sound = s, volume = 1, ns = ns })
  end
end

-- Play a rhythm string inside a loop's function. It lasts settings.beats, else to the end of the cycle (when the
-- loop has bars), else to the end of the current bar.
function play_string(str, settings)
  local lp = in_loop("play_string()")
  local beats = settings and settings.beats
  local ns = settings
  if beats ~= nil then
    ns = {}
    for k, v in _pairs(settings) do if k ~= "beats" then ns[k] = v end end
  end
  ns = check_settings(ns, "play_string", false)
  local tree = _type(str) == "table" and list_tree(str, "play_string") or parse_rhythm(str)
  check_tree(tree, lp.def, lp.name, ns, "play_string")
  local span
  if beats ~= nil then
    check_beats("beats", beats, "play_string", false)
    span = to_ticks(beats, "play_string")
  elseif lp.def.bars then
    span = lp.def.bars * bar_ticks() - lp.cursor
  else
    span = bar_ticks() - lp.cursor % bar_ticks()
  end
  if span <= 0 then fail("play_string: the cycle is already over; give it { beats = ... }") end
  play_tree(lp, tree, span, ns)
end
hit_string = play_string

function cycle() return in_loop("cycle()").cycle end

function first_of(n)
  local lp = in_loop("first_of()")
  if not is_int(n) or n < 1 then fail("first_of(n): n must be a whole number, 1 or more") end
  return lp.cycle % n == 0
end

function last_of(n)
  local lp = in_loop("last_of()")
  if not is_int(n) or n < 1 then fail("last_of(n): n must be a whole number, 1 or more") end
  return lp.cycle % n == n - 1
end

-- ---------------------------------------------------------------------------------------------------------------
-- Signatures: a text that is the same exactly when two versions of a loop play the same. A live change compares
-- them, so that loops that did not change keep playing untouched. A function loop's signature is its text plus the
-- values it uses from outside (its upvalues), so a changed local variable above it counts as a change.
-- ---------------------------------------------------------------------------------------------------------------

local SIG_BUDGET = 600 -- parts at most; anything bigger counts as changed every time

local function never_same()
  M.uniq += 1
  return "?" .. M.uniq
end

local sig_value

local function sig_function(f, seen, out, budget)
  local info = _getinfo(f, "S")
  if info.source ~= "=cart" then
    -- One of the console's own functions: the same function is the same.
    local id = M.fn_ids[f]
    if not id then
      id = M.next_fn_id
      M.next_fn_id += 1
      M.fn_ids[f] = id
    end
    out[#out + 1] = "B" .. id
    return
  end
  out[#out + 1] = "F" .. h_source(info.linedefined, info.lastlinedefined)
  for i = 1, 255 do
    local name, v = _getupvalue(f, i)
    if name == nil then break end
    if name ~= "_ENV" then
      out[#out + 1] = "|" .. name .. "="
      sig_value(v, seen, out, budget)
    end
  end
end

local function key_text(k)
  local t = _type(k)
  if t == "string" then return "s" .. k end
  if t == "number" then return "n" .. _tostr(k, true) end
  if t == "boolean" then return k and "T" or "F" end
  return never_same()
end

sig_value = function(v, seen, out, budget)
  budget.n -= 1
  if budget.n < 0 then
    out[#out + 1] = never_same()
    return
  end
  local t = _type(v)
  if v == nil then out[#out + 1] = "nil"
  elseif t == "number" then out[#out + 1] = _tostr(v, true)
  elseif t == "boolean" then out[#out + 1] = v and "T" or "F"
  elseif t == "string" then out[#out + 1] = "\"" .. #v .. ":" .. v
  elseif t == "table" or t == "function" then
    if seen[v] then
      out[#out + 1] = "^" .. seen[v]
      return
    end
    seen.n += 1
    seen[v] = seen.n
    if t == "function" then return sig_function(v, seen, out, budget) end
    if is_sweep(v) then out[#out + 1] = "sweep" end
    local keys, by = {}, {}
    for k in _pairs(v) do
      local kt = key_text(k)
      keys[#keys + 1] = kt
      by[kt] = k
    end
    _sort(keys)
    out[#out + 1] = "{"
    for kt in each(keys) do
      out[#out + 1] = kt .. "="
      sig_value(v[by[kt]], seen, out, budget)
      out[#out + 1] = ";"
    end
    out[#out + 1] = "}"
  else
    out[#out + 1] = never_same()
  end
end

local function signature(v)
  local out = {}
  sig_value(v, { n = 0 }, out, { n = SIG_BUDGET })
  return _concat(out)
end

local function make_def(name, what, settings)
  local who = "loop " .. q(name)
  local s = check_settings(settings, who, true)
  local def = { settings = s, line = cart_line() }
  if _type(what) == "function" then
    def.kind, def.fn, def.bars = "function", what, s.bars
  elseif _type(what) == "string" or _type(what) == "table" then
    def.kind = "string"
    def.tree = _type(what) == "table" and list_tree(what, who) or parse_rhythm(what)
    def.bars = s.bars or 1
  else
    fail(who .. ": the second value must be a rhythm string, such as \"kick . snare .\", or a function")
  end
  -- Loops made by the top of the program get signatures, for live changes. (A loop made again from _update has
  -- none, so a live change always counts it as changed.)
  if M.stage or not M.main_done then
    def.ssig = signature(s)
    def.sig = def.kind .. ":" .. signature(what) .. "|" .. def.ssig
  end
  return def
end

local function start_music()
  if h_pattern_playing() then
    fail("music() is playing the cart's music patterns, so the music library cannot play as well; stop them with music(-1) first")
  end
  local ar = M.arrangement
  if ar then
    for x in each(ar.sections) do
      for n in _pairs(x.loops) do
        if not M.loops[n] then fail("cart:" .. _tostr(ar.line) .. ": arrange: section " .. q(x.name) .. " lists the loop " .. q(n) .. ", but there is no loop with that name") end
      end
    end
  end
  if not M.seed_set then M.seed = h_pick_seed() end
  M.started = true
  h_start()
end

local function new_loop(name, def)
  local lp = { name = name, id = M.next_id, def = def, cycle = 0, next_bar = 1, mute = {}, fails = 0, ok_cycles = 0,
    hash = name_hash(name), pending = {}, first_bar = 1, hist = {} }
  M.next_id += 1
  M.loops[name] = lp
  push(M.order, lp)
  h_loop(lp.id, name)
  -- The program is a music program (it keeps running and shows the music screen) once it has a loop.
  h_active()
  return lp
end

-- A loop added while the music plays starts at the first bar from b that fits its length (so that its cycles line
-- up with the others), or at b itself with start = "bar".
local function start_from(lp, b)
  local len = lp.def.bars
  if len and lp.def.settings.start ~= "bar" then
    while (b - 1) % len ~= 0 do b += 1 end
  end
  lp.next_bar, lp.first_bar = b, b
  lp.cycle = len and (b - 1) \ len or 0
end

-- A loop taken out of the program (or a live change's new loop that failed) is forgotten.
local function remove_loop(lp)
  lp.stopped, lp.gone = true, true
  M.loops[lp.name] = nil
end

local function sweep_gone()
  local keep = {}
  for lp in each(M.order) do
    if not lp.gone then keep[#keep + 1] = lp end
  end
  M.order = keep
end

function loop(name, what, settings)
  if _type(name) ~= "string" or name == "" then fail("loop: the first value must be the loop's name in quotes, such as \"drums\"") end
  ensure_source()
  local def = make_def(name, what, settings)
  if def.kind == "string" then check_tree(def.tree, def, name, nil, "loop " .. q(name))
  elseif def.settings.sound then check_noiz(def.settings.sound, def, nil, name, "loop " .. q(name)) end
  local st = M.stage
  if st then
    -- A live change: collected, and compared with what plays once the whole top level has run.
    if not st.loops[name] then push(st.order, name) end
    st.loops[name] = def
    st.any = true
    return name
  end
  local lp = M.loops[name]
  if not lp then
    lp = new_loop(name, def)
    if M.started then start_from(lp, next_bar()) end
  elseif M.started then
    lp.next_def, lp.next_at = def, 0 -- takes over at the start of its next cycle
  else
    lp.def = def
  end
  if not M.started and M.main_done then start_music() end
  return name
end

local function get_loop(name, who)
  local lp = M.loops[name]
  if not lp then fail(who .. ": there is no loop called " .. q(name)) end
  return lp
end

local function fade_at(lp, bars, to, b)
  local now = 1
  local f = lp.fade
  if f then now = f.from + (f.to - f.from) * _mid(0, (b - f.start) / f.bars, 1) end
  if to == 1 and timeline_at(lp.mute, b, false) then now = 0 end
  lp.fade = { start = b, bars = bars, from = now, to = to }
  if to == 1 then timeline_set(lp.mute, b, false) end
end

-- mute, unmute, solo, stop_loop and the fades act at a bar: the next one not yet made, or, in a live change, the
-- bar the change takes effect at.
local ACTIONS = {
  mute = function(lp, b) timeline_set(lp.mute, b, true) end,
  unmute = function(lp, b) timeline_set(lp.mute, b, false) end,
  stop_loop = function(lp, b) lp.stop_bar = b end,
  fade_in = function(lp, b, bars) fade_at(lp, bars, 1, b) end,
  fade_out = function(lp, b, bars) fade_at(lp, bars, 0, b) end,
}

local function run_action(a, b)
  if a[1] == "solo" then
    timeline_set(M.solo, b, a[2] or false)
    return
  end
  ACTIONS[a[1]](M.loops[a[2]], b, a[3])
end

local function action(kind, name, bars)
  local st = M.stage
  if kind ~= "solo" or name ~= nil then
    -- In a live change the loop must be in the changed program.
    if st then
      if not st.loops[name] then fail(kind .. ": there is no loop called " .. q(name)) end
    else
      get_loop(name, kind)
    end
  end
  if (kind == "fade_in" or kind == "fade_out") and (not is_int(bars) or bars < 1 or bars > MAX_BARS) then
    fail(kind .. ": the fade takes a whole number of bars, 1 or more")
  end
  local a = { kind, name, bars }
  local text = kind .. "(" .. _tostr(name) .. "," .. _tostr(bars) .. ");"
  if st then
    push(st.actions, a)
    st.action_text = st.action_text .. text
    return
  end
  if not M.main_done then M.top.actions = M.top.actions .. text end
  run_action(a, next_bar())
end

function mute(name) action("mute", name) end
function unmute(name) action("unmute", name) end
function solo(name) action("solo", name) end
-- stop() stays PICO-8's (stop the program); a loop is stopped with stop_loop.
function stop_loop(name) action("stop_loop", name) end
function fade_in(name, bars) action("fade_in", name, bars) end
function fade_out(name, bars) action("fade_out", name, bars) end

-- ---------------------------------------------------------------------------------------------------------------
-- Tempo, bars, swing, seed, sections
-- ---------------------------------------------------------------------------------------------------------------

function tempo(bpm, bars)
  ensure_source()
  if bpm == nil then return h_get_tempo() end
  check_range("tempo", bpm, 20, 300, "tempo")
  if bars ~= nil and (not is_int(bars) or bars < 1 or bars > 64) then fail("tempo(bpm, bars): bars must be a whole number from 1 to 64") end
  local st = M.stage
  if st then
    st.tempo, st.any = { bpm, bars or 0 }, true
    return
  end
  if not M.main_done then M.top.tempo = { bpm, bars or 0 } end
  asked("tempo()")
  h_tempo(bpm, bars or 0, next_bar())
end

function beats_per_bar(n)
  if not is_int(n) or n < 1 or n > 8 then fail("beats_per_bar: give a whole number from 1 to 8, got " .. _tostr(n)) end
  local st = M.stage
  if st then
    if #st.order > 0 then fail("beats_per_bar must come before the first loop") end
    if n ~= M.bpb then
      fail("beats_per_bar is chosen when the music starts, so a live change cannot make it " .. n .. "; press Ctrl+R to start again with " .. n .. " beats to a bar")
    end
    st.any = true
    return
  end
  if M.started or #M.order > 0 then fail("beats_per_bar must come before the first loop") end
  ensure_source()
  asked("beats_per_bar()")
  M.bpb = n
  h_bpb(n)
end

function swing(s)
  check_range("swing", s, 0, 0.5, "swing")
  local st = M.stage
  if st then
    st.swing = s
    return
  end
  if not M.main_done then M.top.swing = s end
  asked("swing()")
  if not M.started then M.swing = s else timeline_set(M.swing_tl, next_bar(), s) end
end

function seed(n)
  if not is_int(n) or n < 0 or n > 32767 then fail("seed: the seed must be a whole number from 0 to 32767, got " .. _tostr(n)) end
  local st = M.stage
  if st then
    st.seed = n
    return
  end
  if not M.main_done then M.top.seed = n end
  asked("seed()")
  if not M.started then
    M.seed, M.seed_set = n, true
  else
    timeline_set(M.seed_tl, next_bar(), n) -- cycles that start from the next bar on use it
  end
end

local function parse_arrangement(list)
  if _type(list) ~= "table" or #list == 0 then fail("arrange: give a list of sections, as in arrange { { \"intro\", 8, { \"drums\" } } }") end
  local ar = { sections = {}, total = 0, rep = list["repeat"] == true, line = cart_line() }
  for k in _pairs(list) do
    if _type(k) ~= "number" and k ~= "repeat" then fail("arrange: " .. q(k) .. " is not a setting of arrange (only repeat = true is)") end
  end
  for i, x in _ipairs(list) do
    local who = "arrange: section " .. i
    if _type(x) ~= "table" or _type(x[1]) ~= "string" or not is_int(x[2]) or x[2] < 1 or _type(x[3]) ~= "table" then
      fail(who .. " must look like { \"name\", bars, { \"loop\", ... } }")
    end
    local sec = { name = x[1], bars = x[2], start = ar.total + 1, loops = {} }
    for n in each(x[3]) do sec.loops[n] = true end
    for k, v in _pairs(x) do
      if k == "fade_in" or k == "fade_out" then
        if not is_int(v) or v < 1 or v > x[2] then fail(who .. ": " .. k .. " must be a whole number of bars, at most the section's " .. x[2]) end
        sec[k] = v
      elseif _type(k) ~= "number" then
        fail(who .. ": " .. q(k) .. " is not a section setting (fade_in and fade_out are)")
      end
    end
    ar.total += x[2]
    if ar.total > MAX_BARS then fail("arrange: the sections add up to more than " .. MAX_BARS .. " bars") end
    push(ar.sections, sec)
  end
  return ar
end

-- What an arrangement plays, for comparing two versions (its line does not count).
local function arr_text(ar)
  if not ar then return "none" end
  return signature({ ar.sections, ar.rep })
end

function arrange(list)
  local st = M.stage
  if not st and M.started then fail("arrange must be at the top of the program, before the music starts (or in a change sent with Ctrl+Enter)") end
  ensure_source()
  local ar = parse_arrangement(list)
  if st then
    st.arr, st.any = ar, true
    return
  end
  M.arrangement = ar
  M.top.arr_text = arr_text(ar)
  asked("arrange")
end

local function require_started(who)
  if not M.started then fail(who .. " tells where the music is, so it can be used once the music has started (in _update or _draw)") end
end

function bar()
  require_started("bar()")
  local b = h_heard()
  return b
end

function beat()
  require_started("beat()")
  local _, bt = h_heard()
  return bt
end

local function section_at()
  local b = h_heard()
  local ar = arr_at(b)
  if not ar then return nil end
  if ar.rep then b = (b - 1) % ar.total + 1 end
  for x in each(ar.sections) do
    if b >= x.start and b < x.start + x.bars then return x.name end
  end
  return nil
end

function section()
  require_started("section()")
  return section_at()
end

-- ---------------------------------------------------------------------------------------------------------------
-- music.*: the source, checks and the music screen. music(n) is still PICO-8's pattern player.
-- ---------------------------------------------------------------------------------------------------------------

local lib = {}

function lib.use(name)
  local st = M.stage
  if st then
    -- A live change keeps the sound source: it is chosen when the music starts.
    if st.used then fail("music.use can be used only once in a program") end
    if st.any then fail("music.use must come before the first loop, tempo or other music line") end
    if not SOURCES[name] then fail("music.use: the sound sources are \"chip\" and \"studio\", got " .. _tostr(name)) end
    if name ~= M.source then
      fail("the sound source is chosen when the program starts, and the music is playing on " .. M.caps.label ..
        "; press Run to start again with music.use(\"" .. name .. "\")")
    end
    st.used = true
    return
  end
  if M.used then fail("music.use can be used only once in a program") end
  if M.source then fail("music.use must come before the first loop, tempo or other music line") end
  if not SOURCES[name] then fail("music.use: the sound sources are \"chip\" and \"studio\", got " .. _tostr(name)) end
  use_source(name)
  M.used = true
  asked("music.use()")
end

function lib.strict()
  if M.stage then M.stage.strict = true return end
  M.strict = true
  asked("music.strict()")
end

function lib.channels(n)
  if not is_int(n) or n < 1 or n > 4 then fail("music.channels(n): n must be 1, 2, 3 or 4 (the music uses channels 0 to n-1)") end
  ensure_source()
  if M.source ~= "chip" then fail("music.channels chooses the chip's channels; " .. M.caps.label .. " has no channels to choose") end
  local st = M.stage
  if st then
    st.channels, st.any = n, true
    return
  end
  if not M.main_done then M.top.channels = n end
  asked("music.channels()")
  h_channels(n)
end

-- When a live change (Ctrl+Enter) takes effect: at the next bar (the default), the next beat, or the next bar that
-- starts a group of n bars (bars 1, n+1, 2n+1, ...: a DJ's phrase).
function lib.switch(mode)
  if mode ~= "bar" and mode ~= "beat" and not (is_int(mode) and mode >= 1 and mode <= 64) then
    fail("music.switch: say when a live change takes effect: \"bar\", \"beat\" or a number of bars from 1 to 64, as in music.switch(4)")
  end
  local st = M.stage
  if st then
    st.switch = mode
    return
  end
  if M.main_done then fail("music.switch belongs at the top of the program: it says when a change sent with Ctrl+Enter takes effect") end
  asked("music.switch()")
  -- At the start it changes nothing: the version sent with Ctrl+Enter says when it takes effect.
end

function lib.since(name)
  require_started("music.since()")
  return h_since(get_loop(name, "music.since").id)
end

local SCREEN_CHARS = 32 -- characters in a line of the screen

-- Words in lines that fit the screen: the first starts with head, the others are indented.
local function word_lines(head, words, out)
  local line = head
  for w in each(words) do
    if #line + 1 + #w > SCREEN_CHARS then
      push(out, line)
      line = " "
    end
    line = line .. " " .. w
  end
  push(out, line)
end

local SOUND_KINDS = { chip = "drums, instruments, waves, sfx", studio = "drums, instruments, kits, library" }
-- The sounds of the source, on the screen (each line fits it) and with printh (under the screen, where the music
-- screen cannot cover them).
function lib.sounds(kind)
  ensure_source()
  if M.stage then M.stage.any = true end
  local caps, lines = M.caps, {}
  if M.source == "chip" then
    if kind == nil or kind == "instruments" then word_lines("instruments:", caps.instruments, lines) end
    if kind == nil or kind == "drums" then word_lines("drums:", DRUM_LIST, lines) end
    if kind == nil or kind == "waves" then word_lines("waves:", caps.waves, lines) end
    if kind == nil or kind == "sfx" then word_lines("sfx:", split_words("chip.sfx0 to chip.sfx63 (the cart's sound effects)"), lines) end
    if #lines == 0 then fail("music.sounds: the kinds are " .. SOUND_KINDS.chip) end
    for l in each(lines) do
      print(l)
      printh(l)
    end
    return
  end
  -- The studio (in Casperaki, where print is the program's output and there is no screen): its sound names hold
  -- spaces, so the kits and the library are listed one name a line.
  if kind == nil or kind == "instruments" then word_lines("instruments:", caps.common, lines) end
  if kind == nil or kind == "drums" then word_lines("drums:", DRUM_LIST, lines) end
  if kind == nil or kind == "kits" then
    push(lines, "kits:")
    for k in each(caps.kits) do push(lines, "  " .. k) end
  end
  if kind == nil or kind == "library" then
    push(lines, "library:")
    for n in each(caps.instruments) do
      if _sfind(n, ".", 1, true) then push(lines, "  " .. n) end
    end
  end
  if #lines == 0 then fail("music.sounds: the kinds are " .. SOUND_KINDS.studio) end
  for l in each(lines) do print(l) end
end

-- All reports: rounded settings, loop errors, and notes that did not fit (from the host).
local function report_lines()
  local out = {}
  for l in each(M.reports) do out[#out + 1] = l end
  local counts = h_counts()
  if counts ~= "" then for l in each(split_csv(counts)) do out[#out + 1] = l end end
  return out
end

function __music_reports() return _concat(report_lines(), "\n") end

local function wrap(s, width)
  local out = {}
  while #s > width do
    local cut = width
    for i = width, 1, -1 do
      if _ssub(s, i, i) == " " then cut = i break end
    end
    out[#out + 1] = _ssub(s, 1, cut)
    s = _ssub(s, cut + 1)
  end
  out[#out + 1] = s
  return out
end

function lib.screen()
  cls(1)
  rectfill(0, 0, 127, 8, 13)
  print("music on the " .. (M.source or "chip"), 2, 2, 7)
  if not M.started then
    print(M.failed and "stopped by an error" or "starting...", 2, 12, 6)
    return
  end
  local b, bt = h_heard()
  print("bar " .. b, 2, 12, 7)
  print("beat " .. _flr(bt), 38, 12, 7)
  print(_tostr(_flr(h_get_tempo() + 0.5)) .. " bpm", 74, 12, 6)
  local sec = section_at()
  if sec then print("section " .. sec, 2, 19, 11) end
  print("seed " .. timeline_at(M.seed_tl, b, M.seed), 74, 19, 6)
  -- One light per beat of the bar.
  for i = 1, M.bpb do
    circfill(4 + (i - 1) * 8, 30, 2, i == _flr(bt) and 10 or 5)
  end
  local y = 38
  for lp in each(M.order) do
    if y > 86 then break end
    local since = h_since(lp.id)
    local lit = since < 0.25
    circfill(4, y + 2, 2, lit and 11 or 3)
    print(lp.name, 10, y, lp.stopped and 5 or 7)
    -- A live change that is still waiting for this loop's next turn.
    if lp.remove_at or (lp.cut and lp.cut.remove) then print("ends", 100, y, 9)
    elseif lp.next_def or lp.cut then print("next", 100, y, 10) end
    y += 7
  end
  local voices, gaps = h_status()
  print("voices " .. voices .. "/4", 2, 92, 6)
  print("sound gaps " .. gaps, 64, 92, gaps > 0 and 8 or 6)
  local lines = report_lines()
  local yy = 100
  for i = _max(1, #lines - 3), #lines do
    for l in each(wrap(lines[i], 31)) do
      if yy <= 122 then print(l, 2, yy, 9) end
      yy += 6
    end
  end
end

-- Without a _draw of its own, a music program (one with loops) shows the music screen.
function __music_draw_default()
  if M.started or #M.order > 0 then lib.screen() end
end

music = _setmt(lib, {
  __call = function(_, n, fade_ms, mask)
    if M.started and _type(n) == "number" and n >= 0 then
      fail("the music library is playing loops, so music(" .. _tostr(n) .. ") cannot play the cart's patterns as well")
    end
    return _pico8_music(n, fade_ms, mask)
  end,
  __index = function(_, k) fail("music." .. _tostr(k) .. " is not part of the music library") end,
})

-- ---------------------------------------------------------------------------------------------------------------
-- Driven by the host
-- ---------------------------------------------------------------------------------------------------------------

-- The cart's top-level code has finished: the music starts now (if the program made loops).
-- A program that set up the music (tempo, swing, ...) but made no loop is told so, on the screen and with printh:
-- those lines act only on loops, and the program carries on as an ordinary cart.
function __music_begin()
  M.main_done = true
  if #M.order > 0 and not M.started then start_music() end
  if #M.order == 0 and M.asked then
    local msg = "there are no loops, so " .. M.asked .. " does nothing until the program makes one, as in loop(\"drums\", \"kick . snare .\")"
    local lines = {}
    word_lines("music:", split_words(msg), lines)
    for l in each(lines) do print(l) end
    printh("music: " .. msg)
  end
end

-- A message for the music screen and printh, and (the first time) for the page: the editor and the console show it.
local function notice(line, text)
  if M.reported[text] then return end
  report(text)
  h_notice(line, text)
end

-- The line of the cart an error comes from, and the message without "cart:12: " in front.
local function error_place(msg, co)
  local line = cart_line(co)
  if _sfind(msg, "^cart:%d+: ") then
    line = line or _tonum(_ssub(msg, 6, _sfind(msg, ":", 6, true) - 1))
    msg = _sgsub(msg, "^cart:%d+: ", "")
  end
  msg = _sgsub(msg, "^[^:%s]+:%d+: ", "")
  return line, msg
end

local HISTORY = 4 -- cycle starts each loop remembers (the look-ahead never makes more than one bar ahead)

local function begin_cycle(lp, b)
  if lp.next_def and b >= lp.next_at then
    local old = lp.def
    lp.def, lp.next_def = lp.next_def, nil
    if lp.next_live then
      -- A version sent with a live change: if its first cycle fails, the old one comes back (decision D12).
      lp.prev_def, lp.fresh = old, true
      if old.ssig ~= lp.def.ssig then lp.first_bar = b end
    else
      lp.first_bar = b
    end
    lp.next_live = nil
  end
  lp.skip, lp.skip_next = lp.skip_next, nil
  lp.cycle_bar = b
  if lp.cycle >= MAX_BARS then
    lp.stopped = true
    report("loop " .. q(lp.name) .. " has played 32767 cycles, the most a program can count, and stopped")
    return false
  end
  local h = lp.hist
  h[#h + 1] = { b, lp.cycle }
  if #h > HISTORY then
    for i = 1, #h - 1 do h[i] = h[i + 1] end
    h[#h] = nil
  end
  lp.cursor, lp.waited, lp.pending = 0, false, {}
  lp.rng = make_stream(timeline_at(M.seed_tl, b, M.seed), lp.hash, lp.cycle)
  local body = lp.def.kind == "function" and lp.def.fn or string_body(lp)
  lp.co = _cocreate(body)
  return true
end

local function end_cycle(lp)
  local bt = bar_ticks()
  local bars = lp.def.bars
  if lp.def.kind == "function" then
    if not lp.waited then
      fail("cart:" .. _tostr(lp.def.line) .. ": loop " .. q(lp.name) .. " must wait at least once, or it would play all its notes at the same moment")
    end
    if bars then
      if lp.cursor > bars * bt then fail("cart:" .. _tostr(lp.def.line) .. ": loop " .. q(lp.name) .. " waited " .. _tostr(lp.cursor / TICKS) .. " beats, more than its " .. bars .. " bars") end
    else
      bars = _max(1, (lp.cursor - 1) \ bt + 1)
    end
  end
  -- Notes still waiting for a wait last to the end of the cycle. (Without the bars setting, counted from the last
  -- bar: bars * bt can pass 32767 when a bar is long.)
  local rest
  if lp.def.bars then rest = bars * bt - lp.cursor
  elseif lp.cursor == 0 then rest = bt
  else rest = (bt - lp.cursor % bt) % bt end
  flush_pending(lp, rest)
  lp.next_bar = lp.cycle_bar + bars
  lp.last_bars = bars
  lp.co = nil
  lp.cycle += 1
  lp.ok_cycles += 1
  lp.fails = 0
  lp.fresh, lp.prev_def = false, nil
end

local function loop_error(lp, err, co)
  local msg = _tostr(err)
  if msg == "__stalled" or msg == "__stopped" then _error(msg, 0) end
  local line
  line, msg = error_place(msg, co)
  local bars = lp.def.bars or lp.last_bars or 1
  lp.co = nil
  local where = "loop " .. q(lp.name) .. (line and (", line " .. line) or "") .. ": " .. msg
  if lp.fresh then
    -- The first cycle of a version sent with a live change failed (decision D12): the version it replaced plays
    -- again from the next cycle; a loop that had no earlier version stops. The rest of the music goes on.
    lp.fresh = false
    if lp.prev_def then
      lp.def, lp.prev_def = lp.prev_def, nil
      lp.next_bar = lp.cycle_bar + bars
      lp.cycle += 1
      notice(line, where .. " (the new version failed, so the old one plays again from its next turn)")
    else
      lp.stopped = true
      notice(line, where .. " (the loop is stopped; correct it and send the change again)")
    end
    return
  end
  if lp.ok_cycles == 0 then
    -- Nothing of this loop has played yet: the program stops with the error, as any other error.
    M.failed = true
    h_fail(line, "loop " .. q(lp.name) .. ": " .. msg)
    return
  end
  lp.fails += 1
  lp.next_bar = lp.cycle_bar + bars
  lp.cycle += 1
  notice(line, where .. " (silent until its next cycle)")
  if lp.fails >= 3 then
    lp.stopped = true
    notice(line, "loop " .. q(lp.name) .. " stopped after failing three cycles in a row")
  end
end

local function before(b1, t1, b2, t2) return b1 < b2 or (b1 == b2 and t1 < t2) end

local function generate_part(lp, hb, ht)
  local bt = bar_ticks()
  while not lp.stopped and not M.failed do
    if not lp.co then
      local b = lp.next_bar
      if lp.remove_at and b >= lp.remove_at then
        remove_loop(lp)
        return
      end
      if lp.stop_bar and b >= lp.stop_bar then lp.stopped = true return end
      if not before(b, 0, hb, ht) then return end
      if not begin_cycle(lp, b) then return end
    end
    if not before(lp.cycle_bar + lp.cursor \ bt, lp.cursor % bt, hb, ht) then return end
    M.current = lp
    local co = lp.co
    local ok, err = _coresume(co)
    M.current = nil
    if not ok then
      loop_error(lp, err, co)
    elseif _costatus(co) == "dead" then
      local ok2, err2 = _pcall(end_cycle, lp)
      if not ok2 then loop_error(lp, err2, nil) end
    end
  end
end

-- The arrangement, for a host that makes a song of the program (Casperaki's "Make song"): whether it goes round
-- (repeat = true), then each section's name and bars. Nothing when the program has no arrangement.
function __music_arrangement()
  local ar = M.arrangement
  if not ar then return end
  local out = { ar.rep }
  for x in each(ar.sections) do
    push(out, x.name)
    push(out, x.bars)
  end
  return _unpack(out)
end

-- Drop what the loop made from its cycle that started at h ({ bar, cycle }) on, and make it again from there.
local function rewind(lp, h)
  h_drop(lp.id, h[1], 0)
  lp.co, lp.pending = nil, {}
  lp.next_bar, lp.cycle = h[1], h[2]
  local hist = lp.hist
  while #hist > 0 and hist[#hist][1] >= h[1] do hist[#hist] = nil end
end

-- A live change jumps into the middle of a loop's cycle (music.switch("beat"), or switch = "bar"): from the cut on,
-- the new version plays as if it had been playing all along, so it starts at the beginning of its own cycle that
-- holds the cut and its notes before the cut are left out. (A cycle depends only on its number, so it comes out
-- the same.) A loop taken out of the program just ends at the cut.
local function cut_in(lp, c)
  h_drop(lp.id, c.bar, c.tick)
  if c.remove then
    remove_loop(lp)
    return
  end
  local base
  for i = #lp.hist, 1, -1 do
    if lp.hist[i][1] <= c.bar then
      base = lp.hist[i]
      break
    end
  end
  local s, n
  if base then
    local k = (c.bar - base[1]) \ c.def.bars
    s, n = base[1] + k * c.def.bars, base[2] + k
  elseif lp.hist[1] then
    s, n = lp.hist[1][1], lp.hist[1][2] -- every cycle it made starts after the cut
  else
    s, n = lp.next_bar, lp.cycle -- it has not started yet
  end
  lp.co, lp.pending = nil, {}
  local hist = lp.hist
  while #hist > 0 and hist[#hist][1] >= s do hist[#hist] = nil end
  lp.next_bar, lp.cycle = s, n
  local old = lp.def
  lp.def, lp.next_def, lp.next_live = c.def, nil, nil
  lp.prev_def, lp.fresh = old, true
  if old.ssig ~= c.def.ssig then lp.first_bar = s end
  lp.skip_next = { c.bar, c.tick }
end

local function generate(lp, hb, ht)
  generate_part(lp, hb, ht)
  local c = lp.cut
  if c and not lp.stopped and not M.failed and before(c.bar, c.tick, hb, ht) then
    lp.cut = nil
    cut_in(lp, c)
    generate_part(lp, hb, ht)
  end
end

-- The host is about to make more sound: generate every loop up to the point it asks for.
function __music_tick()
  if not M.started or M.failed or M.finished then return end
  local hb, ht = h_horizon()
  M.gen_bar, M.gen_tick = hb, ht
  for lp in each(M.order) do
    generate(lp, hb, ht)
    if M.failed then return end
  end
  sweep_gone()
  local ar = arr_at(hb)
  if ar and not ar.rep and hb > ar.total then
    M.finished = true
    h_finish(ar.total + 1)
  end
end

-- ---------------------------------------------------------------------------------------------------------------
-- Live changes (docs/music-code.md section 2.11)
-- ---------------------------------------------------------------------------------------------------------------

local NIL = {} -- a global the changed program set to nil

local function new_stage()
  return { loops = {}, order = {}, actions = {}, action_text = "", any = false, used = false, strict = false }
end

local function tempo_text(t)
  if not t then return "120/0" end -- a program without tempo() plays at 120
  return _tostr(t[1], true) .. "/" .. t[2]
end

-- Where a change asked for at (b, t) takes effect: the next bar, the next beat, or the next bar starting a group of
-- n bars.
local function boundary(b, t, mode)
  if mode == "beat" then
    local k = (t + TICKS - 1) \ TICKS * TICKS
    if k >= bar_ticks() then return b + 1, 0 end
    return b, k
  end
  if t > 0 then b += 1 end
  if mode ~= "bar" then
    while (b - 1) % mode ~= 0 do b += 1 end
  end
  return b, 0
end

-- The earliest cycle of a loop that starts at or after bar b and has already been made (made ahead of the sound).
local function made_from(lp, b)
  local hist, first = lp.hist, nil
  for i = #hist, 1, -1 do
    if hist[i][1] >= b then first = hist[i] else break end
  end
  if first and first == hist[1] and #hist == HISTORY then
    _error("music: loop " .. q(lp.name) .. " made more cycles ahead of the sound than it remembers")
  end
  return first
end

-- Compare the changed program (st) with what plays: which loops are new, changed, back to what plays now, taken
-- out or started again, and what else changed. Returns nil, line, message when the change cannot be made.
local function plan_change(st)
  local plan = { changed = {}, added = {}, revived = {}, back = {}, removed = {} }
  local mode = st.switch or "bar"
  for name in each(st.order) do
    local def = st.loops[name]
    local lp = M.loops[name]
    local kind
    if not lp then
      kind = "added"
    elseif lp.stopped then
      if def.sig ~= lp.def.sig then kind = "revived" end -- unchanged, it stays stopped
    else
      local removing = lp.remove_at or (lp.cut and lp.cut.remove)
      local coming = lp.next_def or lp.def
      if lp.cut and not lp.cut.remove then coming = lp.cut.def end
      if not removing and def.sig == coming.sig then
        kind = nil -- plays on untouched (or what is already waiting goes ahead)
      elseif def.sig == lp.def.sig then
        kind = "back" -- the same as what plays now: anything waiting is called off
      else
        kind = "changed"
      end
    end
    if kind then push(plan[kind], name) end
    if kind == "changed" and (mode == "beat" or def.settings.switch == "bar") and not def.bars then
      local why = mode == "beat" and "music.switch(\"beat\") makes changed loops jump in at the next beat"
        or "switch = \"bar\" makes it jump in at the next bar"
      return nil, def.line, "loop " .. q(name) .. ": " .. why .. ", into the middle of its turn, so it needs to know how long its turn is: add bars, as in { bars = 1 }"
    end
  end
  for lp in each(M.order) do
    if not st.loops[lp.name] and not lp.remove_at and not (lp.cut and lp.cut.remove) then push(plan.removed, lp.name) end
  end
  local ar = st.arr
  if ar then
    for x in each(ar.sections) do
      for n in _pairs(x.loops) do
        if not st.loops[n] then return nil, ar.line, "arrange: section " .. q(x.name) .. " lists the loop " .. q(n) .. ", but there is no loop with that name" end
      end
    end
  end
  local top = M.top
  plan.arr_text = arr_text(ar)
  plan.tempo = tempo_text(st.tempo) ~= tempo_text(top.tempo)
  plan.swing = (st.swing or 0) ~= (top.swing or 0)
  plan.seed = st.seed ~= nil and st.seed ~= top.seed
  plan.arr = plan.arr_text ~= (top.arr_text or "none")
  plan.actions = st.action_text ~= top.actions
  plan.channels = (st.channels or 4) ~= (top.channels or 4)
  -- These change at a bar that has not been made yet (the tempo map and the timelines cannot change behind the
  -- look-ahead), so a change with them waits for that bar.
  plan.global = plan.tempo or plan.swing or plan.seed or plan.arr or plan.actions
  return plan
end

local function csv(list) return _concat(list, ",") end

local function apply_change(st, plan)
  local mode = st.switch or "bar"
  local eb, et
  if plan.global then eb, et = M.gen_bar, M.gen_tick else eb, et = h_now() end
  local bb, bt = boundary(eb, et, mode)
  local gb = bt > 0 and bb + 1 or bb -- the bar where tempo, swing, seed, arrangement and mutes change
  local cut_all = mode == "beat"

  if plan.tempo then
    local t = st.tempo or { 120, 0 }
    h_tempo(t[1], t[2], gb)
  end
  if plan.swing then timeline_set(M.swing_tl, gb, st.swing or 0) end
  if plan.seed then timeline_set(M.seed_tl, gb, st.seed) end
  if plan.arr then timeline_set(M.arr_tl, gb, st.arr or false) end
  if plan.channels then h_channels(st.channels or 4) end
  M.strict = st.strict

  for name in each(plan.changed) do
    local lp, def = M.loops[name], st.loops[name]
    lp.remove_at, lp.stop_bar = nil, nil
    if cut_all or def.settings.switch == "bar" then
      lp.next_def, lp.next_live = nil, nil
      lp.cut = { def = def, bar = bb, tick = bt }
    else
      lp.cut = nil
      local h = made_from(lp, bb)
      if h then rewind(lp, h) end
      lp.next_def, lp.next_at, lp.next_live = def, bb, true
    end
  end
  for name in each(plan.back) do
    local lp = M.loops[name]
    lp.cut, lp.next_def, lp.next_live, lp.remove_at = nil, nil, nil, nil
  end
  local first = bt > 0 and bb + 1 or bb
  for name in each(plan.revived) do
    local lp = M.loops[name]
    lp.stopped, lp.stop_bar, lp.fails = false, nil, 0
    lp.def, lp.next_def, lp.next_live, lp.cut, lp.remove_at, lp.prev_def = st.loops[name], nil, nil, nil, nil, nil
    lp.co, lp.pending = nil, {}
    start_from(lp, first)
    lp.fresh = true
  end
  for name in each(plan.added) do
    local lp = new_loop(name, st.loops[name])
    start_from(lp, first)
    lp.fresh = true
  end
  for name in each(plan.removed) do
    local lp = M.loops[name]
    lp.next_def, lp.next_live = nil, nil
    if lp.stopped then
      remove_loop(lp)
    elseif cut_all or lp.def.settings.switch == "bar" then
      lp.cut = { remove = true, bar = bb, tick = bt }
    else
      local h = made_from(lp, bb)
      if h then
        h_drop(lp.id, h[1], 0)
        remove_loop(lp)
      else
        lp.remove_at = bb
      end
    end
  end
  sweep_gone()
  if plan.actions then
    -- The mute, unmute and solo calls at the top say how the music should be: what the old version's calls did is
    -- undone first (so taking out a mute line unmutes the loop). Fades are movements, not states: they are left.
    for lp in each(M.order) do timeline_set(lp.mute, gb, false) end
    timeline_set(M.solo, gb, false)
    for a in each(st.actions) do run_action(a, gb) end
  end

  M.top = { tempo = st.tempo, swing = st.swing, seed = st.seed or M.top.seed, arr_text = plan.arr_text,
    channels = st.channels, actions = st.action_text }
  local changed = {}
  for name in each(plan.changed) do push(changed, name) end
  for name in each(plan.back) do push(changed, name) end
  for name in each(plan.revived) do push(changed, name) end
  local nothing = #changed == 0 and #plan.added == 0 and #plan.removed == 0 and not plan.global and not plan.channels
  h_live(true, nil, nil, bb, bt, csv(changed), csv(plan.added), csv(plan.removed), nothing)
end

-- The changed program, compiled into __live by the host: run its top level with every music call collected, then
-- make the change, or report why not (the old version plays on, unchanged).
function __music_update()
  local fn = __live
  __live = nil
  if _type(fn) ~= "function" then _error("music: __music_update needs the changed program, compiled into __live") end
  if not M.started or M.failed or M.finished then _error("music: a live change can only be made while the music plays") end
  local uv = _getupvalue(fn, 1)
  if uv ~= "_ENV" then _error("music: the changed program's first upvalue is " .. _tostr(uv) .. ", not _ENV") end
  -- The new top level's global variables are kept aside until it has run without an error.
  local writes = {}
  _setupvalue(fn, 1, _setmt({}, {
    __index = function(_, k)
      local v = writes[k]
      if v == NIL then return nil end
      if v ~= nil then return v end
      return G[k]
    end,
    __newindex = function(_, k, v)
      if v == nil then writes[k] = NIL else writes[k] = v end
    end,
  }))
  local st = new_stage()
  M.stage = st
  local co = _cocreate(fn)
  -- As the top level when the program starts, so that flip() is noticed (it waits for the next frame) instead of
  -- being taken for flip() in a coroutine of the cart's own.
  local main = __main_co
  __main_co = co
  local ok, err = _coresume(co)
  __main_co = main
  M.stage = nil
  local line, msg
  if not ok then
    msg = _tostr(err)
    if msg == "__stalled" or msg == "__stopped" then _error(msg, 0) end
    line, msg = error_place(msg, co)
  elseif _costatus(co) ~= "dead" then
    line = cart_line(co)
    msg = "flip() waits for the next frame, which the top of the program cannot do in a live change; put it in _init, _update or _draw"
  end
  local plan
  if not msg then
    plan, line, msg = plan_change(st)
  end
  if not plan then
    h_live(false, line, msg)
    return
  end
  for k, v in _pairs(writes) do
    if v == NIL then G[k] = nil else G[k] = v end
  end
  _setupvalue(fn, 1, G)
  apply_change(st, plan)
end
