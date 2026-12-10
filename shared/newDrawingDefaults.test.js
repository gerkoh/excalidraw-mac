import { describe, it, expect, vi } from "vitest";
import { blankInitialData, newDrawingAppState } from "./newDrawingDefaults.mjs";

describe("newDrawingAppState", () => {
  it("changes nothing when the block is missing or empty", () => {
    const warn = vi.fn();
    expect(newDrawingAppState(undefined, warn)).toBeNull();
    expect(newDrawingAppState(null, warn)).toBeNull();
    expect(newDrawingAppState({}, warn)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("maps every setting onto Excalidraw's appState", () => {
    const warn = vi.fn();
    expect(
      newDrawingAppState(
        {
          font: "Nunito",
          strokeColor: "#e03131",
          backgroundColor: "#a5d8ff",
          fillStyle: "hachure",
          strokeWidth: 4,
          roughness: 0,
          canvasBackground: "#f8f9fa",
          grid: true,
        },
        warn,
      ),
    ).toEqual({
      currentItemFontFamily: 6,
      currentItemStrokeColor: "#e03131",
      currentItemBackgroundColor: "#a5d8ff",
      currentItemFillStyle: "hachure",
      currentItemStrokeWidth: 4,
      currentItemRoughness: 0,
      viewBackgroundColor: "#f8f9fa",
      gridModeEnabled: true,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("applies only the keys the user set", () => {
    expect(newDrawingAppState({ grid: false }, vi.fn())).toEqual({ gridModeEnabled: false });
  });

  it("accepts names for fonts, stroke widths and roughness, in any case", () => {
    expect(
      newDrawingAppState(
        { font: "comic shanns", strokeWidth: "extraBold", roughness: "Cartoonist" },
        vi.fn(),
      ),
    ).toEqual({ currentItemFontFamily: 8, currentItemStrokeWidth: 4, currentItemRoughness: 2 });
    expect(newDrawingAppState({ font: "hand-drawn" }, vi.fn())).toEqual({
      currentItemFontFamily: 5,
    });
    expect(newDrawingAppState({ font: "Code" }, vi.fn())).toEqual({ currentItemFontFamily: 8 });
  });

  it("accepts short hex, alpha hex and color keywords", () => {
    expect(
      newDrawingAppState(
        { strokeColor: "#000", backgroundColor: "transparent", canvasBackground: "#ffffff80" },
        vi.fn(),
      ),
    ).toEqual({
      currentItemStrokeColor: "#000",
      currentItemBackgroundColor: "transparent",
      viewBackgroundColor: "#ffffff80",
    });
  });

  it("skips invalid values with a warning and keeps the valid ones", () => {
    const warn = vi.fn();
    expect(
      newDrawingAppState(
        {
          font: "Comic Sans",
          strokeColor: "#12345",
          backgroundColor: 42,
          fillStyle: "dots",
          strokeWidth: -1,
          roughness: 1.5,
          canvasBackground: "rgb(0, 0, 0)",
          grid: "yes",
          fontt: "Nunito",
          roughnes: 2,
          strokeColorr: "#000",
        },
        warn,
      ),
    ).toBeNull();
    expect(warn).toHaveBeenCalledTimes(11);

    const partial = vi.fn();
    expect(newDrawingAppState({ font: "nope", grid: true }, partial)).toEqual({
      gridModeEnabled: true,
    });
    expect(partial).toHaveBeenCalledTimes(1);
  });

  it("rejects out-of-range stroke widths", () => {
    expect(newDrawingAppState({ strokeWidth: 0 }, vi.fn())).toBeNull();
    expect(newDrawingAppState({ strokeWidth: 100 }, vi.fn())).toBeNull();
    expect(newDrawingAppState({ strokeWidth: NaN }, vi.fn())).toBeNull();
    expect(newDrawingAppState({ strokeWidth: 1.5 }, vi.fn())).toEqual({
      currentItemStrokeWidth: 1.5,
    });
  });

  it("ignores a block that isn't an object", () => {
    for (const raw of ["Nunito", 3, true, ["font"]]) {
      const warn = vi.fn();
      expect(newDrawingAppState(raw, warn)).toBeNull();
      expect(warn).toHaveBeenCalledTimes(1);
    }
  });

  it("is not fooled by inherited property names", () => {
    expect(newDrawingAppState({ font: "constructor", toString: 1 }, vi.fn())).toBeNull();
  });
});

describe("blankInitialData", () => {
  it("is null with no overrides, so blank tabs load exactly as before", () => {
    expect(blankInitialData(null)).toBeNull();
  });

  it("wraps overrides in an empty scene", () => {
    expect(blankInitialData({ gridModeEnabled: true })).toEqual({
      elements: [],
      appState: { gridModeEnabled: true },
    });
  });
});
