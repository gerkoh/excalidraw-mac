import { useCallback, useLayoutEffect, useRef } from "react";

// Where a change to a text ends in the new text: after what was put in, or where something was
// taken out. Found from what the two texts share at their start and at their end.
export const changeEnd = (before, after) => {
  const shortest = Math.min(before.length, after.length);
  let start = 0;
  while (start < shortest && before[start] === after[start]) start += 1;
  let end = 0;
  while (
    end < shortest - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) {
    end += 1;
  }
  return after.length - end;
};

// A text field whose text is put back by the editor's own undo and redo loses its cursor to the
// end of the text. Call the returned function just before an undo or a redo, and the cursor is
// left where that step changed the text instead.
export default function useUndoCaret(inputRef, text) {
  const beforeRef = useRef(null);
  useLayoutEffect(() => {
    if (beforeRef.current === null) return;
    const at = changeEnd(beforeRef.current, text);
    beforeRef.current = null;
    inputRef.current?.setSelectionRange(at, at);
  }, [inputRef, text]);
  return useCallback(() => {
    beforeRef.current = text;
  }, [text]);
}
