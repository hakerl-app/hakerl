import ReactMarkdown from "react-markdown";

/**
 * Renders a Markdown text (task descriptions, later comments). react-markdown never renders raw
 * HTML from the text, so user content cannot inject markup or scripts.
 */
export function Markdown({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-2 break-words [&_code]:rounded-sm [&_code]:bg-muted [&_code]:px-1 [&_h1]:text-md [&_li]:ml-5 [&_ol]:list-decimal [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_ul]:list-disc">
      <ReactMarkdown
        components={{
          // Links leave the app: open them in a new tab without giving the page a handle on ours.
          a: ({ children, href }) => (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-secondary-foreground underline"
            >
              {children}
            </a>
          ),
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
