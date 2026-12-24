import { describe, expect } from "vitest";
import { detectInAppThemeChange } from "./themeUtils";
import { cases } from "../../../test/cases.js";

describe("detectInAppThemeChange", () => {
  cases([
    [
      "first onChange after mount",
      { previousAppTheme: null, nextAppTheme: "dark", propTheme: "light" },
    ],
    [
      "first onChange (undefined previous)",
      { previousAppTheme: undefined, nextAppTheme: "dark", propTheme: "light" },
    ],
    ["no change", { previousAppTheme: "dark", nextAppTheme: "dark", propTheme: "light" }],
    [
      "prop-driven change (system went dark)",
      { previousAppTheme: "light", nextAppTheme: "dark", propTheme: "dark" },
    ],
    [
      "prop-driven change (menu chose light)",
      { previousAppTheme: "dark", nextAppTheme: "light", propTheme: "light" },
    ],
    [
      "stale onChange after the prop changed",
      { previousAppTheme: "light", nextAppTheme: "light", propTheme: "dark" },
    ],
    [
      "unknown next theme",
      { previousAppTheme: "light", nextAppTheme: "sepia", propTheme: "light" },
    ],
    [
      "missing next theme",
      { previousAppTheme: "light", nextAppTheme: undefined, propTheme: "light" },
    ],
  ])("returns null for %s", (_label, args) => {
    expect(detectInAppThemeChange(args)).toBeNull();
  });
});
