// Bridge between z8lua (the PICO-8 dialect of Lua, the same Lua the family's games console runs) and the
// TypeScript script runner of @casperaki/song-script.
//
// Adapted from the games console's bridge (casperaki64 apps/code/wasm/shim.cpp). Changes from that copy:
//   - no PICO-8 RAM: the music app has no screen, sprites or memory map;
//   - a memory cap: the Lua state gets an allocator that refuses to grow past a limit, so a runaway script
//     fails with Lua's "not enough memory" error instead of eating the browser tab;
//   - only the libraries the preludes need are opened (base, PICO-8 functions, coroutine, table, string, debug);
//     io, os, package and the eris persistence library are never opened. debug is there for the music library
//     (music.lua keeps debug.getinfo, to name the program's line in its messages); both preludes remove the global
//     `debug` before a script runs, as the games console does, so no script can reach it (debug.sethook would undo
//     the time limit).
//   - errors find their line in a script ("=script", a song script) or a music program ("=cart", the chunk name
//     the games console gives programs, which music.lua looks for).
//
// Values cross the boundary through fixed buffers of `Val` records:
//   type 0 nil, 1 boolean (num = 0/1), 2 number (num = raw 16.16 fixed-point bits),
//   3 string (str/len, bytes), 4 table, 5 function, 6 other.
// Tables never cross: the Lua prelude builds the song, section, track and note objects itself and talks to the
// host with plain values only (see src/prelude.ts).
// Host (TypeScript) functions are registered by id; every call goes to js_host_call.

#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

#include "lua.h"
#include "lauxlib.h"
#include "lualib.h"

extern "C" {
// Imported from wasm/library.js
int js_host_call(int id, int nargs);  // returns nret >= 0, or -1 to raise rets[0] as an error
int js_hook();                        // returns 0 to continue, 1 = the time limit is used up
}

struct Val {
    int32_t type;
    int32_t num;
    const char *str;
    int32_t len;
};

static const int MAX_VALS = 8192;
static lua_State *L = nullptr;
static Val args[MAX_VALS];
static Val rets[MAX_VALS];
static std::string arg_strs[MAX_VALS];
static std::string err_msg;
static char retbuf[0x40000];  // host writes returned string bytes here
static int err_line = -1;
static const char *SCRIPT_CHUNK = "=script";
static const char *CART_CHUNK = "=cart";
static int hook_every_n = 1000;

// --- memory cap -------------------------------------------------------------------------------------------------

struct MemCap {
    size_t used;
    size_t limit;
};
static MemCap mem = {0, 0};

// Lua's allocator contract (lua_Alloc): free when nsize is 0, otherwise allocate or resize. When `ptr` is NULL,
// `osize` names the kind of object, not a size, so the old size counts as 0. Growing past the limit returns NULL,
// which Lua turns into a full garbage collection and, if that does not free enough, the error "not enough memory".
// Shrinking never fails.
static void *capped_alloc(void *ud, void *ptr, size_t osize, size_t nsize) {
    MemCap *m = static_cast<MemCap *>(ud);
    size_t old = ptr ? osize : 0;
    if (nsize == 0) {
        free(ptr);
        m->used -= old;
        return nullptr;
    }
    if (nsize > old && m->used - old + nsize > m->limit) return nullptr;
    void *p = realloc(ptr, nsize);
    if (!p) return nullptr;
    m->used = m->used - old + nsize;
    return p;
}

static int panic(lua_State *Ls) {
    fprintf(stderr, "PANIC: unprotected error in call to Lua API (%s)\n", lua_tostring(Ls, -1));
    return 0;
}

// --- values -----------------------------------------------------------------------------------------------------

static void read_val(lua_State *Ls, int idx, Val &v, std::string &store) {
    switch (lua_type(Ls, idx)) {
    case LUA_TNIL: case LUA_TNONE: v.type = 0; v.num = 0; break;
    case LUA_TBOOLEAN: v.type = 1; v.num = lua_toboolean(Ls, idx); break;
    case LUA_TNUMBER: v.type = 2; v.num = lua_tonumber(Ls, idx).bits(); break;
    case LUA_TSTRING: {
        size_t len;
        const char *s = lua_tolstring(Ls, idx, &len);
        store.assign(s, len);
        v.type = 3; v.str = store.data(); v.len = (int32_t)len;
        break;
    }
    case LUA_TTABLE: v.type = 4; break;
    case LUA_TFUNCTION: v.type = 5; break;
    default: v.type = 6; break;
    }
}

static void push_val(lua_State *Ls, const Val &v) {
    switch (v.type) {
    case 0: lua_pushnil(Ls); break;
    case 1: lua_pushboolean(Ls, v.num); break;
    case 2: lua_pushnumber(Ls, z8::fix32::frombits(v.num)); break;
    case 3: lua_pushlstring(Ls, v.str, v.len); break;
    default: luaL_error(Ls, "internal: host returned an unsupported value type %d", v.type);
    }
}

static int host_fn(lua_State *Ls) {
    int id = (int)lua_tointeger(Ls, lua_upvalueindex(1));
    int n = lua_gettop(Ls);
    if (n > MAX_VALS) return luaL_error(Ls, "too many arguments (%d, the most is %d)", n, MAX_VALS);
    for (int i = 0; i < n; i++) read_val(Ls, i + 1, args[i], arg_strs[i]);
    int nret = js_host_call(id, n);
    if (nret < 0) {
        lua_pushlstring(Ls, rets[0].str, rets[0].len);
        return lua_error(Ls);
    }
    luaL_checkstack(Ls, nret, "too many results");
    for (int i = 0; i < nret; i++) push_val(Ls, rets[i]);
    return nret;
}

// --- time limit -------------------------------------------------------------------------------------------------

static void count_hook(lua_State *Ls, lua_Debug *) {
    if (js_hook() == 1) {
        // The time limit is sticky (the host keeps answering 1): check after every instruction so a pcall or
        // coresume that catches the error cannot keep the script running.
        lua_sethook(Ls, count_hook, LUA_MASKCOUNT, 1);
        luaL_error(Ls, "__stalled");
    }
}

// --- errors -----------------------------------------------------------------------------------------------------

// Message handler: remember the line of the innermost frame that belongs to the script or music program (not a
// prelude).
static int msgh(lua_State *Ls) {
    lua_Debug ar;
    err_line = -1;
    for (int level = 0; lua_getstack(Ls, level, &ar); level++) {
        lua_getinfo(Ls, "Sl", &ar);
        if ((std::strcmp(ar.source, SCRIPT_CHUNK) == 0 || std::strcmp(ar.source, CART_CHUNK) == 0) && ar.currentline > 0) {
            err_line = ar.currentline;
            break;
        }
    }
    if (!lua_isstring(Ls, 1)) {
        lua_pushfstring(Ls, "(error object is a %s value)", luaL_typename(Ls, 1));
    }
    return 1;
}

static int finish(int status) {
    if (status == LUA_OK) return 0;
    size_t len;
    const char *s = lua_tolstring(L, -1, &len);
    err_msg.assign(s ? s : "(no message)", s ? len : 12);
    lua_pop(L, 1);
    return status;
}

extern "C" {

void *z_args() { return args; }
void *z_rets() { return rets; }
char *z_retbuf() { return retbuf; }
int z_retbuf_size() { return (int)sizeof(retbuf); }
const char *z_errmsg() { return err_msg.c_str(); }
int z_errmsg_len() { return (int)err_msg.size(); }
int z_errline() { return err_line; }
int z_mem_used() { return (int)mem.used; }

// A fresh Lua state (closing the previous one), with the count hook and a memory cap of `mem_limit` bytes.
int z_init(int hook_every, int mem_limit) {
    if (L) lua_close(L);
    L = nullptr;
    mem.used = 0;
    mem.limit = (size_t)mem_limit;
    L = lua_newstate(capped_alloc, &mem);
    if (!L) return -1;
    lua_atpanic(L, &panic);
    luaL_requiref(L, "_G", luaopen_base, 1);
    lua_pop(L, 1);
    luaL_requiref(L, "_G", luaopen_pico8, 1);
    lua_pop(L, 1);
    luaL_requiref(L, LUA_COLIBNAME, luaopen_coroutine, 1);
    lua_pop(L, 1);
    luaL_requiref(L, LUA_TABLIBNAME, luaopen_table, 1);
    lua_pop(L, 1);
    luaL_requiref(L, LUA_STRLIBNAME, luaopen_string, 1);
    lua_pop(L, 1);
    luaL_requiref(L, LUA_DBLIBNAME, luaopen_debug, 1);
    lua_pop(L, 1);
    hook_every_n = hook_every;
    lua_sethook(L, count_hook, LUA_MASKCOUNT, hook_every);
    return 0;
}

void z_register(const char *name, int id) {
    lua_pushinteger(L, id);
    lua_pushcclosure(L, host_fn, 1);
    lua_setglobal(L, name);
}

// Compile and run a chunk. Returns 0 ok, LUA_ERRSYNTAX, LUA_ERRRUN, LUA_ERRMEM, ...
int z_run(const char *code, int len, const char *chunkname) {
    err_line = -1;
    lua_pushcfunction(L, msgh);
    int base = lua_gettop(L);
    int status = luaL_loadbuffer(L, code, len, chunkname);
    if (status != LUA_OK) {
        lua_remove(L, base);
        return finish(status);
    }
    status = lua_pcall(L, 0, 0, base);
    lua_remove(L, base);
    return finish(status);
}

}
