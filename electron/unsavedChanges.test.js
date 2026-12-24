import { describe, it, expect, vi } from "vitest";
import { createRequire } from "module";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const {
  DEFAULT_DOCUMENT_STATE,
  UNSAVED_CHOICES,
  UNSAVED_ACTIONS,
  PROMPT_OPTIONS,
  choiceFromResponse,
  decideUnsavedChangesAction,
  confirmUnsavedChanges,
} = require("./unsavedChanges");

const state = (overrides = {}) => ({
  dirty: true,
  hasFilePath: false,
  hasContent: true,
  ...overrides,
});

const { SAVE, DONT_SAVE, CANCEL } = UNSAVED_CHOICES;
const { PROCEED, SAVE_AS } = UNSAVED_ACTIONS;

describe("choiceFromResponse", () => {
  cases([[-1], [3], [99], [undefined], [null], ["0"]])(
    "unknown response %j is treated as Cancel",
    (response) => {
      expect(choiceFromResponse(response)).toBe(CANCEL);
    },
  );
});

describe("PROMPT_OPTIONS", () => {
  it("offers Save, Don't Save, Cancel in macOS order", () => {
    expect(PROMPT_OPTIONS.buttons).toEqual(["Save", "Don't Save", "Cancel"]);
  });

  it("asks the question in the message and explains the risk in the detail", () => {
    expect(PROMPT_OPTIONS.message).toBe(
      "Do you want to save the changes you made to this drawing?",
    );
    expect(PROMPT_OPTIONS.detail).toMatch(/lost/);
  });
});

describe("decideUnsavedChangesAction", () => {
  cases([
    ["clean", state({ dirty: false })],
    ["has a file path (auto-saved)", state({ hasFilePath: true })],
    ["empty", state({ hasContent: false })],
    ["the default state", DEFAULT_DOCUMENT_STATE],
  ])("proceeds without consulting the choice when %s", (_label, documentState) => {
    for (const choice of [SAVE, DONT_SAVE, CANCEL, undefined]) {
      expect(decideUnsavedChangesAction(documentState, choice)).toBe(PROCEED);
    }
  });
});

describe("confirmUnsavedChanges", () => {
  it("does not show a dialog when no prompt is needed", async () => {
    const showMessageBox = vi.fn();
    await expect(confirmUnsavedChanges(state({ dirty: false }), showMessageBox)).resolves.toBe(
      PROCEED,
    );
    expect(showMessageBox).not.toHaveBeenCalled();
  });

  cases([
    [0, SAVE_AS],
    [1, PROCEED],
    [2, CANCEL],
  ])("maps button %i to %s", async (response, action) => {
    const showMessageBox = vi.fn(() => Promise.resolve({ response }));
    await expect(confirmUnsavedChanges(state(), showMessageBox)).resolves.toBe(action);
    expect(showMessageBox).toHaveBeenCalledTimes(1);
    expect(showMessageBox).toHaveBeenCalledWith(PROMPT_OPTIONS);
  });
});
