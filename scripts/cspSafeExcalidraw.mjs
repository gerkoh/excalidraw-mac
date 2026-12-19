// A Vite plugin that makes Excalidraw work under the app's security policy
// (electron/appProtocol.js), which blocks code made from strings and other servers.
//
// - Its font subsetter (Emscripten output) builds three small wrapper functions with
//   `new Function(...)`. Blocked, SVG exports would silently embed whole fonts. They are
//   replaced with closures that do the same.
// - Every bundled font lists a copy on esm.sh as a fallback. The app ships all the fonts.
//
// One replacement is for speed, not the policy:
//
// - Every editor asks, on every frame the screen draws and for as long as it is open, whether a
//   collaborator's laser pointer needs drawing. The app has no collaborators, so each open tab
//   woke the page 120 times a second for nothing. The check now stops while there are none.
//
// The replacements match the published code exactly, and the build fails when one doesn't, so
// an Excalidraw upgrade can't drop them unnoticed.

// `new Function("body", "return function <name>() { return body.apply(this, arguments) }")`
export const namedFunction = (name, body) =>
  Object.defineProperty(
    function () {
      return body.apply(this, arguments);
    },
    "name",
    { value: name },
  );

// The JS side of a C++ function: converts the arguments, calls it, cleans up and converts the
// result. `context` and `types` are what Emscripten passes to the code it generates:
// types[0] is the return type, types[1] the class (for methods), and the rest the arguments.
export const invoker = (context, types, isMethod, needsDestructorStack, returns) => {
  const [throwBindingError, invoke, fn, runDestructors] = context;
  const expected = types.length - 2;
  return function (...args) {
    if (args.length !== expected) {
      throwBindingError(
        `function called with ${args.length} arguments, expected ${expected} args!`,
      );
    }
    const destructors = needsDestructorStack ? [] : null;
    const firstType = isMethod ? 1 : 2;
    const values = isMethod ? [this, ...args] : args;
    const wired = values.map((value, i) => types[firstType + i].toWireType(destructors, value));
    const result = invoke(fn, ...wired);
    if (needsDestructorStack) runDestructors(destructors);
    else wired.forEach((value, i) => types[firstType + i].destructorFunction?.(value));
    return returns ? types[0].fromWireType(result) : undefined;
  };
};

const REPLACEMENTS = [
  {
    from: 'new Function("body",`return function ${A}() {\n    "use strict";    return body.apply(this, arguments);\n};\n`)(g)',
    to: `(${namedFunction})(A,g)`,
  },
  {
    from: 'new Function("dynCall","rawFunction",D)(B,g)',
    to: "((...args)=>B(g,...args))",
  },
  {
    from: "RC(Function,d).apply(null,X)",
    to: `(${invoker})(X,g,i,D,h)`,
  },
  {
    from: "return r.push(new URL(n,jn.ASSETS_FALLBACK_URL)),r}",
    to: "return r}",
  },
  {
    from: "onFrame(){this.updateCollabTrails()}",
    to: "onFrame(){this.updateCollabTrails();return this.app.state.collaborators.size===0}",
  },
];

export const cspSafeExcalidraw = (replacements = REPLACEMENTS) => {
  const missing = new Set();
  return {
    name: "csp-safe-excalidraw",
    apply: "build",
    buildStart() {
      for (const replacement of replacements) missing.add(replacement);
    },
    transform(code, id) {
      if (!id.includes("/@excalidraw/excalidraw/dist/prod/")) return null;
      let result = code;
      for (const replacement of replacements) {
        const parts = result.split(replacement.from);
        if (parts.length !== 2) continue;
        result = parts.join(replacement.to);
        missing.delete(replacement);
      }
      return result === code ? null : { code: result, map: null };
    },
    buildEnd(error) {
      if (error || missing.size === 0) return;
      const list = [...missing].map(({ from }) => `  ${from.split("\n")[0]}`).join("\n");
      this.error(
        `Excalidraw's code changed, so these no longer match (see scripts/cspSafeExcalidraw.mjs):\n${list}`,
      );
    },
  };
};
