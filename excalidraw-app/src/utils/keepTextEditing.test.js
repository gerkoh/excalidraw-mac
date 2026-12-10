import { afterEach, describe, expect, it, vi } from "vitest";
import { keepTextEditingOnAppSwitch } from "./keepTextEditing";

describe("keepTextEditingOnAppSwitch", () => {
  let stop;
  afterEach(() => {
    stop?.();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
  });

  const editor = () => {
    const textarea = document.createElement("textarea");
    textarea.classList.add("excalidraw-wysiwyg");
    textarea.onblur = vi.fn();
    document.body.append(textarea);
    return textarea;
  };

  it("keeps the text box open when the window loses focus", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    stop = keepTextEditingOnAppSwitch();
    const textarea = editor();
    textarea.dispatchEvent(new window.FocusEvent("blur"));
    expect(textarea.onblur).not.toHaveBeenCalled();
  });

  it("still ends editing on a click elsewhere in the app", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    stop = keepTextEditingOnAppSwitch();
    const textarea = editor();
    textarea.dispatchEvent(new window.FocusEvent("blur"));
    expect(textarea.onblur).toHaveBeenCalled();
  });

  it("leaves other fields alone", () => {
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    stop = keepTextEditingOnAppSwitch();
    const input = document.createElement("input");
    input.onblur = vi.fn();
    document.body.append(input);
    input.dispatchEvent(new window.FocusEvent("blur"));
    expect(input.onblur).toHaveBeenCalled();
  });
});
