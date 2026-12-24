import { type ReactNode } from "react";

/** `code` and **bold** of one line; everything else is plain text. */
function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/).map((part, index) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={index} className="font-mono text-sm break-words">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    return part;
  });
}

/**
 * What is new (I10): the few forms CHANGELOG.md uses, as React elements. Never as HTML, and
 * links stay text: the page only shows what the file says.
 */
export function UpdateNotes({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let items: string[] = [];
  const flush = () => {
    if (items.length === 0) return;
    blocks.push(
      <ul key={blocks.length} className="flex list-disc flex-col gap-1 pl-5">
        {items.map((item, index) => (
          <li key={index}>{inline(item)}</li>
        ))}
      </ul>,
    );
    items = [];
  };
  for (const line of text.split("\n")) {
    const item = /^\s*[-*] (.+)$/.exec(line);
    if (item?.[1] !== undefined) {
      items.push(item[1]);
      continue;
    }
    if (line.trim() === "") continue;
    flush();
    const heading = /^(#{2,}) (.+)$/.exec(line);
    if (heading?.[2] === undefined) {
      blocks.push(<p key={blocks.length}>{inline(line)}</p>);
    } else if (heading[1] === "##") {
      blocks.push(
        <h4 key={blocks.length} className="font-semibold">
          {inline(heading[2])}
        </h4>,
      );
    } else {
      blocks.push(
        <h5 key={blocks.length} className="font-medium">
          {inline(heading[2])}
        </h5>,
      );
    }
  }
  flush();
  return <>{blocks}</>;
}
