/** Sends the keyboard to the list, or to its search field, when a select opens. */
export function focusOptionList(event: Event) {
  const popup = event.currentTarget as HTMLElement | null;
  const target = popup?.querySelector<HTMLElement>("input[role=combobox], [data-autofocus]");
  if (target) {
    event.preventDefault();
    target.focus();
  }
}
