import { vi } from "vitest";

// jsdom has no FontFace or canvas text metrics. Tests that run Excalidraw's real
// element converter (which measures labels) import this before importing Excalidraw.
vi.stubGlobal(
  "FontFace",
  class {
    constructor(family) {
      this.family = family;
    }
    load() {
      return Promise.resolve(this);
    }
  },
);

if (!document.fonts) {
  Object.defineProperty(document, "fonts", {
    value: {
      add: () => {},
      check: () => true,
      load: () => Promise.resolve([]),
      ready: Promise.resolve(),
    },
  });
}

// Fixed-width text: every character is 10px wide.
HTMLCanvasElement.prototype.getContext = () => ({
  measureText: (text) => ({ width: text.length * 10 }),
  font: "",
});
