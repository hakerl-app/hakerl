import { CheckIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

/*
 * The drawn boxes of the app (design guide, "Gestaltung 2"). The real input stays in the page,
 * invisible: screen readers, the space bar and forms work as with a box of the browser. It is
 * 44px large and centred on the drawn form, so the touch area is right without taking room.
 * These are the only files with <input type="checkbox"> and <input type="radio"> (a test
 * watches over that).
 */

const HIDDEN_INPUT =
  "peer absolute top-1/2 left-1/2 size-11 -translate-1/2 cursor-pointer opacity-0 disabled:cursor-not-allowed";
const FOCUS =
  "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary";

type BoxProps = Omit<ComponentProps<"input">, "type">;

/**
 * The box of a multiple choice in a form, e.g. when taking over a suggestion of the AI.
 * Not for switching something on and off (that is the Switch) and not for ticking off a task
 * (that is the round Check).
 */
function Checkbox({ className, ...props }: BoxProps) {
  return (
    <span className={cn("relative inline-grid size-[1.125rem] shrink-0", className)}>
      <input type="checkbox" className={HIDDEN_INPUT} {...props} />
      <span
        aria-hidden="true"
        data-mark="box"
        className={cn(
          "pointer-events-none grid size-full place-items-center rounded-sm text-primary-foreground inset-ring-[1.5px] inset-ring-track transition-[background-color,box-shadow]",
          "peer-hover:inset-ring-2 peer-hover:inset-ring-primary peer-checked:bg-primary peer-checked:inset-ring-0",
          "peer-disabled:opacity-50 peer-checked:[&>svg]:opacity-100",
          FOCUS,
        )}
      >
        <CheckIcon className="size-3.5 opacity-0" strokeWidth={3} />
      </span>
    </span>
  );
}

/** The round check for ticking off a task or a subtask. The tick draws itself. */
function Check({ className, ...props }: BoxProps) {
  return (
    <span className={cn("relative inline-grid size-5 shrink-0", className)}>
      <input type="checkbox" className={HIDDEN_INPUT} {...props} />
      <span
        aria-hidden="true"
        data-mark="check"
        className={cn(
          "pointer-events-none grid size-full place-items-center rounded-full inset-ring-[1.6px] inset-ring-track transition-[background-color,box-shadow]",
          "peer-hover:inset-ring-2 peer-hover:inset-ring-primary peer-checked:bg-primary peer-checked:inset-ring-0",
          "peer-disabled:opacity-50 peer-checked:[&_path]:[stroke-dashoffset:0]",
          FOCUS,
        )}
      >
        <svg
          viewBox="0 0 16 16"
          className="size-3 fill-none stroke-primary-foreground stroke-3 [stroke-linecap:round] [stroke-linejoin:round]"
        >
          <path
            d="M3.5 8.5l3 3 6-7"
            className="transition-[stroke-dashoffset] duration-(--dur-open) ease-soft [stroke-dasharray:18] [stroke-dashoffset:18]"
          />
        </svg>
      </span>
    </span>
  );
}

/** A radio button with its drawn dot, for a short choice in a form. */
function Radio({ className, ...props }: BoxProps) {
  return (
    <span className={cn("relative inline-grid size-[1.125rem] shrink-0", className)}>
      <input type="radio" className={HIDDEN_INPUT} {...props} />
      <span
        aria-hidden="true"
        data-mark="radio"
        className={cn(
          "pointer-events-none size-full rounded-full inset-ring-[1.5px] inset-ring-track transition-[box-shadow]",
          "peer-hover:inset-ring-2 peer-hover:inset-ring-primary peer-checked:inset-ring-[5px] peer-checked:inset-ring-primary peer-disabled:opacity-50",
          FOCUS,
        )}
      />
    </span>
  );
}

interface RadioTileProps extends BoxProps {
  children: ReactNode;
  /** Attributes of the tile itself, e.g. data-template for a tile in its own colours. */
  tile?: Record<`data-${string}`, string>;
}

/**
 * One choice of several as a tile with free content. The chosen tile has a frame in the accent
 * colour; the whole tile takes the click.
 */
function RadioTile({ children, tile, className, ...props }: RadioTileProps) {
  return (
    <label
      data-mark="tile"
      className={cn(
        "relative flex cursor-pointer rounded-lg bg-card p-3 inset-ring inset-ring-border transition-[background-color,box-shadow]",
        "hover:bg-side has-checked:inset-ring-2 has-checked:inset-ring-primary has-disabled:cursor-not-allowed has-disabled:opacity-60",
        "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary",
        className,
      )}
      {...tile}
    >
      <input
        type="radio"
        className="peer absolute inset-0 size-full cursor-pointer opacity-0"
        {...props}
      />
      {children}
    </label>
  );
}

interface RadioCardProps extends Omit<BoxProps, "title"> {
  /** The name of the choice. */
  title: ReactNode;
  /** One sentence that says what the choice means. */
  description?: ReactNode;
}

/** One choice of several as a card with a name and a sentence (kind of a project, visibility). */
function RadioCard({ title, description, className, ...props }: RadioCardProps) {
  return (
    <RadioTile className={cn("items-start gap-3", className)} {...props}>
      <span
        aria-hidden="true"
        data-mark="radio"
        className="pointer-events-none mt-0.5 size-[1.125rem] shrink-0 rounded-full inset-ring-[1.5px] inset-ring-track transition-[box-shadow] peer-checked:inset-ring-[5px] peer-checked:inset-ring-primary"
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="font-medium">{title}</span>
        {description ? <span className="text-sm text-muted-foreground">{description}</span> : null}
      </span>
    </RadioTile>
  );
}

interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
}

interface SegmentedProps<T extends string> {
  /** Name of the group for screen readers. */
  "aria-label"?: string;
  "aria-labelledby"?: string;
  /** Name of the radio group in the form; every group on a page needs its own. */
  name: string;
  value: T;
  onValueChange: (value: T) => void;
  options: readonly SegmentedOption<T>[];
  className?: string | undefined;
}

/**
 * The segmented control ("Umschalter"): two to four choices next to each other in a well, the
 * chosen part is raised. Underneath it is a group of radio buttons.
 */
function Segmented<T extends string>({
  name,
  value,
  onValueChange,
  options,
  className,
  ...aria
}: SegmentedProps<T>) {
  return (
    <div
      role="radiogroup"
      className={cn("inline-flex h-control items-center rounded-md bg-well p-[3px]", className)}
      {...aria}
    >
      {options.map((option) => (
        <label
          key={option.value}
          data-mark="segment"
          className={cn(
            // Below 360 px a little less space at the sides, so that three parts fit (W1).
            "relative inline-flex h-full flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-sm px-3 font-medium whitespace-nowrap text-muted-foreground transition-[background-color,color,box-shadow] max-[22.5rem]:px-2",
            // The touch area of a part reaches to 44px: over the rim of the well and beyond.
            "before:absolute before:inset-x-0 before:-inset-y-[calc((44px-var(--h))/2+3px)]",
            "hover:text-foreground has-checked:bg-raised has-checked:font-semibold has-checked:text-foreground has-checked:shadow-card",
            "has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary",
          )}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
            checked={value === option.value}
            onChange={() => {
              onValueChange(option.value);
            }}
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}

export { Check, Checkbox, Radio, RadioCard, RadioTile, Segmented };
