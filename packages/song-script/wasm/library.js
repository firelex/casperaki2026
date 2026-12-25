// Emscripten JS library: forwards Lua-to-host calls and the time-limit hook to handlers installed on the module
// instance by src/lua.ts.
addToLibrary({
  js_host_call: function (id, nargs) {
    return Module.hostCall(id, nargs);
  },
  js_hook: function () {
    return Module.hook();
  },
});
