/**
 * Swallows the click that a pointer leaves behind once what it acted on is gone: a menu that
 * closed under a tap (V54), or a row that was let go after a drag. Without this the click
 * lands on what lies below, the link of a task. A click in a menu is meant and passes, and so
 * does everything after the pointer goes down again.
 */
export function swallowNextClick(): void {
  const end = () => {
    window.removeEventListener("click", stop, { capture: true });
    window.removeEventListener("pointerdown", end, { capture: true });
  };
  const stop = (event: MouseEvent) => {
    end();
    if (event.target instanceof Element && event.target.closest("[role=menu]")) return;
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("click", stop, { capture: true });
  window.addEventListener("pointerdown", end, { capture: true });
  window.setTimeout(end, 400);
}
