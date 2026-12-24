import { useState } from "react";

/** An entry the server did not take, with the reason. */
export interface FailedEntry {
  readonly text: string;
  readonly error: unknown;
}

/**
 * A field for several entries one after the other: cards, columns, tasks. The field is empty
 * again the moment an entry is sent, so the next one can be typed while the first is still on
 * its way; nothing typed meanwhile is lost or mixed into the entry before.
 *
 * An entry the server refuses comes back into the field when that is still empty. The failure
 * names the entry either way, so it is never lost without a word.
 *
 * @param send stores one entry; rejects when the server refuses it
 */
export function useQuickEntry(send: (text: string) => Promise<unknown>) {
  const [text, setText] = useState("");
  const [failed, setFailed] = useState<FailedEntry | null>(null);
  const submit = () => {
    const wanted = text.trim();
    if (!wanted) return;
    setText("");
    setFailed(null);
    send(wanted).catch((error: unknown) => {
      setText((current) => (current === "" ? wanted : current));
      setFailed({ text: wanted, error });
    });
  };
  return { text, setText, submit, failed };
}
