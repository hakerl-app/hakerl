/** Kinds of <input> that take no text: a box, a button, a slider. */
const NO_TEXT = /^(checkbox|radio|button|submit|reset|range|color|file|image)$/;

/**
 * Whether a key press belongs to something that is being typed: a field, a text area, a list
 * of choices of the browser, or text that can be edited. There the keys belong to the typing.
 */
export function isTextField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || /^(TEXTAREA|SELECT)$/.test(target.tagName)) return true;
  // A box that was just ticked keeps the focus; it is no field to type into.
  return target instanceof HTMLInputElement && !NO_TEXT.test(target.type);
}
