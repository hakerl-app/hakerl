import { CircleAlertIcon } from "lucide-react";

/** Error message of a whole form: icon plus text, announced immediately. */
export function FormError({ message }: { message: string | null | undefined }) {
  return (
    // The place of the message is always there, so that a new message is read out. Empty, it
    // is taken out of the flow: it adds no gap to the column or row it stands in.
    <div role="alert" aria-live="assertive" className="empty:absolute">
      {message ? (
        <p className="flex items-start gap-2 rounded-lg border border-destructive p-3 font-medium text-destructive">
          <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4.5 shrink-0" />
          <span className="whitespace-pre-line">{message}</span>
        </p>
      ) : null}
    </div>
  );
}
