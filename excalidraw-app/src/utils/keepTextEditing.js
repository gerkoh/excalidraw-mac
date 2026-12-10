// Excalidraw ends text editing when its text box loses focus, and ⌘Tab to another app counts.
// When the whole window is losing focus (not a click inside the app), stop that blur before it
// reaches the text box: editing stays open and Chromium puts the caret back on return.
export function keepTextEditingOnAppSwitch(win = window, doc = document) {
  const onBlur = (event) => {
    if (doc.hasFocus()) return;
    const target = event.target;
    if (target?.classList?.contains("excalidraw-wysiwyg")) event.stopImmediatePropagation();
  };
  win.addEventListener("blur", onBlur, true);
  return () => win.removeEventListener("blur", onBlur, true);
}
