#!/usr/bin/env bash
# Builds z8lua (PICO-8's Lua, as the family's games console uses it) + wasm/shim.cpp into
# src/wasm/z8lua.mjs and src/wasm/z8lua.wasm. The built files are committed, so only a change to the shim or the
# z8lua version needs this script (and Emscripten's em++).
# z8lua source: https://github.com/samhocevar/z8lua at commit 4a7089ea55556aef95a82a618d7bf19c1be1b568 (the commit
# the games console builds), cloned into vendor/z8lua (git-ignored).
set -euo pipefail
cd "$(dirname "$0")/.."
Z=vendor/z8lua
COMMIT=4a7089ea55556aef95a82a618d7bf19c1be1b568
if [ ! -d "$Z" ]; then
  git clone https://github.com/samhocevar/z8lua.git "$Z"
fi
git -C "$Z" checkout -q "$COMMIT"
SRC=""
# The same z8lua files as the console's build. The debug and eris libraries (and linit.c, which would open them)
# are compiled in but never opened: the shim opens only the libraries it names.
for f in lapi lauxlib lbaselib lbitlib lcode lcorolib lctype ldblib ldebug ldo ldump lfunc lgc linit \
         llex lmem lobject lopcodes lparser lpico8lib lstate lstring lstrlib ltable ltablib ltm lundump lvm lzio eris; do
  SRC="$SRC $Z/$f.c"
done
mkdir -p src/wasm
em++ -O2 -std=c++17 -fwasm-exceptions -include cstdlib -x c++ $SRC wasm/shim.cpp -I"$Z" \
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker,node \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=33554432 \
  -sEXPORTED_FUNCTIONS=_z_init,_z_register,_z_run,_z_args,_z_rets,_z_retbuf,_z_retbuf_size,_z_errmsg,_z_errmsg_len,_z_errline,_z_mem_used,_malloc,_free \
  -sEXPORTED_RUNTIME_METHODS=HEAPU8,HEAP32 \
  --js-library wasm/library.js \
  -o src/wasm/z8lua.mjs
echo "built src/wasm/z8lua.mjs"
