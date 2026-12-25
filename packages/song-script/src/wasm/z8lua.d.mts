// The Emscripten build of z8lua + wasm/shim.cpp (wasm/build.sh). src/lua.ts describes the module it returns.
declare const createModule: () => Promise<unknown>;
export default createModule;
