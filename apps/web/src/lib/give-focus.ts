/**
 * Gives the focus to a control, or to the page itself (`#main`) when the control is gone. The
 * page must stay where it is then: Safari would scroll to the start of the content a moment
 * later, past the header (V81).
 */
export function giveFocus(target: HTMLElement | null | undefined): void {
  target?.focus({ preventScroll: target.id === "main" });
}
