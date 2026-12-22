import { useEffect } from "react";

// True when the keyboard focus is on nothing the user can type into or press: the page itself, or
// something in a hidden tab (those layers are inert).
export const focusRestsNowhere = () => {
  const element = document.activeElement;
  return !element || element === document.body || Boolean(element.closest("[inert]"));
};

// Excalidraw hears its shortcuts only while the focus is inside its own element, and nothing but a
// click puts it there. This hands the focus to the shown tab's canvas whenever it rests nowhere:
// when the tab is shown (at launch, on a tab switch, after a dialog or the slides panel closes)
// and when the window comes back from another app. It never takes the focus from something that
// holds it, such as text being typed or a tab reached with the Tab key.
export default function useCanvasFocus({ enabled, focusCanvas, slidesShown }) {
  useEffect(() => {
    if (!enabled) return undefined;
    const claim = () => {
      if (focusRestsNowhere()) focusCanvas();
    };
    claim();
    window.addEventListener("focus", claim);
    return () => window.removeEventListener("focus", claim);
    // slidesShown: closing the panel drops the focus it held
  }, [enabled, focusCanvas, slidesShown]);
}
