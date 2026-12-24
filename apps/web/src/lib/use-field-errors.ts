import { useCallback, useEffect, useRef, useState } from "react";

type Found<K extends string> = Partial<Record<K, string | false | null | undefined>>;

interface FieldErrors<K extends string> {
  /** Goes on the form as its ref: the first field with an error is looked up in it. */
  form: (node: HTMLFormElement | null) => void;
  /** The messages by field; a field without one has no entry. */
  errors: Partial<Record<K, string>>;
  /**
   * Takes what the check of the form found. True when nothing is wrong. Otherwise the messages
   * appear at their fields and the first of these fields gets the keyboard focus.
   */
  check: (found: Found<K>) => boolean;
  /** Takes the message of one field away, e.g. as soon as somebody types in it. */
  clear: (key: K) => void;
}

/**
 * Errors at the fields of a form (design guide, "Gestaltung 2"). The main button of a form is
 * not switched off in advance: a click checks, and what is missing is said at the field.
 */
export function useFieldErrors<K extends string>(): FieldErrors<K> {
  const [errors, setErrors] = useState<Partial<Record<K, string>>>({});
  const node = useRef<HTMLFormElement | null>(null);
  const focusFirst = useRef(false);
  const form = useCallback((element: HTMLFormElement | null) => {
    node.current = element;
  }, []);

  // After the messages are on the page: the first field that carries one.
  useEffect(() => {
    if (!focusFirst.current) return;
    focusFirst.current = false;
    node.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  });

  const check = useCallback((found: Found<K>) => {
    const messages: Partial<Record<K, string>> = {};
    for (const key of Object.keys(found) as K[]) {
      const message: string | false | null | undefined = found[key];
      if (message) messages[key] = message;
    }
    setErrors(messages);
    const clean = Object.keys(messages).length === 0;
    focusFirst.current = !clean;
    return clean;
  }, []);

  const clear = useCallback((key: K) => {
    setErrors((current) => {
      if (!(key in current)) return current;
      const rest: Partial<Record<K, string>> = {};
      for (const other of Object.keys(current) as K[]) {
        if (other !== key) rest[other] = current[other];
      }
      return rest;
    });
  }, []);

  return { form, errors, check, clear };
}
