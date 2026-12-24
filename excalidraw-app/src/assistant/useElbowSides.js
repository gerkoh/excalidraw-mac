import { useEffect } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { resideElbows } from "./sceneOps";

// When the user lets go after moving something, the right-angle arrows an assistant drew are
// put back on the sides of their shapes that face each other (see resideElbows). It is done as
// the pointer comes up, so it is part of the same step to undo as the move itself.
export default function useElbowSides(api) {
  useEffect(() => {
    if (!api?.onPointerUp) return undefined;
    return api.onPointerUp(() => {
      const elements = api.getSceneElementsIncludingDeleted();
      const next = resideElbows(elements);
      if (next !== elements) {
        api.updateScene({ elements: next, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
      }
    });
  }, [api]);
}
