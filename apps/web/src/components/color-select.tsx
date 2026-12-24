import type { ComponentProps } from "react";

import { Select } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { colorName } from "@/tasks/label-colors";

/**
 * The dot of a colour of design/tokens.json (labels A9, projects C15): round, in the colour of
 * the label. The name next to it always says which colour or which label it is.
 */
export function ColorDot({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-color-dot={color}
      className={cn(
        "size-2.5 shrink-0 rounded-full bg-muted-foreground",
        `bg-label-${color}-foreground`,
        className,
      )}
    />
  );
}

type ColorSelectProps = Omit<ComponentProps<typeof Select<string>>, "options"> & {
  /** The colours to choose from, by their names in design/tokens.json. */
  colors: readonly string[];
  /** The entry for no colour, with the value "", when one may be chosen. */
  none?: string;
};

/**
 * "Farbauswahl" (design guide): a select of colours, each entry with its dot and its name.
 * The same for the colour of a label and of a project.
 */
export function ColorSelect({ colors, none, ...props }: ColorSelectProps) {
  return (
    <Select
      {...props}
      options={[
        ...(none === undefined ? [] : [{ value: "", label: none }]),
        ...colors.map((color) => ({
          value: color,
          label: colorName(color),
          icon: <ColorDot color={color} />,
        })),
      ]}
    />
  );
}
