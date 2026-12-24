import { type PointerEvent, type ReactNode, useRef } from "react";

import { useEffects } from "./use-effects";

/**
 * The light cone over the board (J6): in the template "Overdrive" a soft round glow follows
 * the mouse or the pen. It lies behind the cards and takes no click. A finger has no cone.
 * The glow only moves (`transform`); the page does not render once more for it. Whether it
 * shows at all, the template and the pointer decide in CSS ([data-spotlight]).
 */
export function Spotlight({ children }: { children: ReactNode }) {
  const { motion } = useEffects();
  const light = useRef<HTMLDivElement>(null);
  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const element = light.current;
    if (!element || event.pointerType === "touch") return;
    const box = event.currentTarget.getBoundingClientRect();
    element.style.setProperty("--spot-x", `${String(Math.round(event.clientX - box.left))}px`);
    element.style.setProperty("--spot-y", `${String(Math.round(event.clientY - box.top))}px`);
    element.dataset["on"] = "";
  };
  // The wrapper is always there, so that the board keeps its place in the tree when effects
  // go off for a moment (a window in the background): nothing of it is built anew. Without
  // effects it has no box of its own ("contents"), and there is no light.
  return (
    <div
      className={motion ? "relative isolate" : "contents"}
      onPointerMove={follow}
      onPointerLeave={() => {
        if (light.current) delete light.current.dataset["on"];
      }}
    >
      {motion ? (
        <div
          aria-hidden="true"
          data-spotlight
          className="pointer-events-none absolute inset-0 -z-10 overflow-hidden"
        >
          <div ref={light} />
        </div>
      ) : null}
      {children}
    </div>
  );
}
