import { cn } from "@/lib/utils";

interface AvatarProps {
  name: string;
  initials: string;
  /** True when the name stands next to the circle anyway: then it is not read out twice. */
  decorative?: boolean;
  className?: string;
}

/** Initials of a person in a circle (design guide "Karte"); the full name is read aloud. */
export function Avatar({ name, initials, decorative = false, className }: AvatarProps) {
  return (
    <span
      {...(decorative ? { "aria-hidden": true } : { title: name })}
      className={cn(
        "inline-flex size-6.5 shrink-0 items-center justify-center rounded-full bg-secondary text-2xs font-semibold text-secondary-foreground",
        className,
      )}
    >
      <span aria-hidden="true">{initials}</span>
      {decorative ? null : <span className="sr-only">{name}</span>}
    </span>
  );
}
