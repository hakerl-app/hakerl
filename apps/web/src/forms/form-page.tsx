import {
  DESCRIPTION_MAX,
  type FormRequest,
  type FormRequestDone,
  type FormView,
  TASK_TITLE_MAX,
} from "@hakerl/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleCheckIcon, SendIcon } from "lucide-react";
import { type SyntheticEvent, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { api, ApiRequestError } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useUser } from "@/auth/user-context";
import { DateFormField } from "@/components/date-form-field";
import { EmptyState } from "@/components/empty-state";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { usePageTitle } from "@/layout/page-title";
import { NotFoundPage } from "@/routes/not-found";

/**
 * The page of a form (E5, spec 4.20): /forms/:token. Anybody signed in sends a request
 * here, also without access to the project behind it, which the page never names. Afterwards it
 * says what was sent and offers „Noch eine Anfrage“. Without a sign-in the app leads to the
 * sign-in and back here.
 */
export function FormPage() {
  const { t } = useTranslation();
  const { token = "" } = useParams();
  const view = useQuery({
    queryKey: ["form", token],
    queryFn: () => api<FormView>(`/forms/${token}`),
    retry: false,
  });
  const hidden = view.error instanceof ApiRequestError && view.error.status === 404;
  usePageTitle(
    view.data?.title ?? (hidden ? t("forms.page.notFoundTitle") : undefined),
    undefined,
    view.data ? t("forms.page.tab", { title: view.data.title }) : undefined,
  );
  if (view.isPending) return <p role="status">{t("common.loading")}</p>;
  // Unknown, switched off, or its project put aside: all the same.
  if (hidden) return <NotFoundPage text={t("forms.page.notFound")} />;
  if (!view.data) return <FormError message={errorMessage(t, view.error)} />;
  return <RequestForm key={token} token={token} form={view.data} />;
}

function RequestForm({ token, form }: { token: string; form: FormView }) {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const id = useId();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [due, setDue] = useState("");
  const [titleError, setTitleError] = useState<string | undefined>(undefined);
  const [sent, setSent] = useState<FormRequestDone | null>(null);
  const titleField = useRef<HTMLInputElement>(null);
  const send = useMutation({
    mutationFn: (body: FormRequest) =>
      api<FormRequestDone>(`/forms/${token}`, { method: "POST", body }),
    onSuccess: (done) => {
      setSent(done);
      setTitle("");
      setDescription("");
      setDue("");
    },
  });
  if (sent) {
    const when = new Intl.DateTimeFormat(i18n.language, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: user.timezone,
    }).format(new Date(sent.createdAt));
    return (
      <div role="status" data-form-sent>
        <EmptyState
          icon={CircleCheckIcon}
          title={t("forms.page.sentTitle")}
          text={t("forms.page.sentText", { title: sent.title, when })}
          action={
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                send.reset();
                setSent(null);
                // The field of the title gets the keyboard once it is back.
                requestAnimationFrame(() => titleField.current?.focus());
              }}
            >
              {t("forms.page.another")}
            </Button>
          }
        />
      </div>
    );
  }
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    if (send.isPending) return;
    const wanted = title.trim();
    if (!wanted) {
      setTitleError(t("forms.page.titleMissing"));
      titleField.current?.focus();
      return;
    }
    send.mutate({
      title: wanted,
      ...(form.askDescription && description.trim() ? { description } : {}),
      ...(form.askDue && due ? { due } : {}),
    });
  };
  return (
    <form noValidate className="flex max-w-xl flex-col gap-4" onSubmit={submit}>
      {form.intro ? <p className="break-words whitespace-pre-line">{form.intro}</p> : null}
      <FormField
        ref={titleField}
        label={t("forms.page.title")}
        autoComplete="off"
        maxLength={TASK_TITLE_MAX}
        required
        value={title}
        error={titleError}
        onChange={(event) => {
          setTitle(event.target.value);
          setTitleError(undefined);
        }}
      />
      {form.askDescription ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-description`} className="field-label">
            {t("forms.page.description")}
          </label>
          <Textarea
            id={`${id}-description`}
            maxLength={DESCRIPTION_MAX}
            rows={5}
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
            }}
          />
        </div>
      ) : null}
      {form.askDue ? (
        <DateFormField
          label={t("forms.page.due")}
          hint={t("forms.page.dueHint")}
          value={due}
          onChange={(date) => {
            setDue(date);
          }}
        />
      ) : null}
      <FormError message={send.error ? errorMessage(t, send.error) : null} />
      <div>
        <Button type="submit" loading={send.isPending}>
          <SendIcon aria-hidden="true" />
          {t("forms.page.send")}
        </Button>
      </div>
    </form>
  );
}
