import { SparklesIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useEffects } from "@/effects/use-effects";

/** How long one character takes to appear in the bubble. */
const PER_CHARACTER_MS = 22;

/**
 * A speech bubble of the AI (K17): the greeting of the day plan. With effects it builds up
 * character by character; without, it stands there at once. A screen reader gets the whole
 * text once, never the pieces. The bubble has its final size from the start: nothing below
 * it moves while it fills. A new text needs a new bubble (key).
 */
export function SpeechBubble({ text }: { text: string }) {
  const { motion } = useEffects();
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (!motion) return;
    let count = 0;
    const timer = window.setInterval(() => {
      count += 1;
      setShown(count);
      // Written out: the clock stops.
      if (count >= text.length) window.clearInterval(timer);
    }, PER_CHARACTER_MS);
    return () => {
      window.clearInterval(timer);
    };
  }, [motion, text]);
  const visible = motion ? text.slice(0, shown) : text;
  return (
    <div data-speech-bubble className="flex items-start gap-2">
      <span
        aria-hidden="true"
        className="grid size-8 shrink-0 place-items-center rounded-full bg-secondary text-secondary-foreground"
      >
        <SparklesIcon className="size-4" />
      </span>
      <div className="min-w-0 flex-1 rounded-xl rounded-tl-md bg-secondary px-3 py-2 text-secondary-foreground">
        <p className="sr-only">{text}</p>
        <p aria-hidden="true" className="break-words whitespace-pre-wrap">
          {visible}
          <span className="invisible">{text.slice(visible.length)}</span>
        </p>
      </div>
    </div>
  );
}
