import { type PasskeyInfo, PASSKEY_LIMIT, PASSKEY_NAME_MAX } from "@hakerl/shared";
import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import { useQueryClient } from "@tanstack/react-query";
import { ScanFaceIcon } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { FormDialog } from "@/components/ui/dialog";
import { deviceName } from "@/routes/settings/device-name";
import { Section } from "@/routes/settings/section";
import { useSystemMutations } from "@/system/queries";

import { errorMessage } from "./error-message";
import { AUTH_OPTIONS_KEY } from "./microsoft";
import { wayHere } from "./passkey-way";
import {
  passkeyError,
  PASSKEYS_KEY,
  passkeysPossibleAt,
  passkeysWorkHere,
  usePasskeyMutations,
  usePasskeys,
} from "./passkeys";
import { useUser } from "./user-context";

/**
 * Einstellungen → Sicherheit, "Passkeys" (I13): the devices that sign in without a password.
 * Adding and deleting ask for the password. Where passkeys cannot work, the reason stands in
 * place of the button.
 */
export function PasskeysSection() {
  const { t, i18n } = useTranslation();
  const user = useUser();
  const queryClient = useQueryClient();
  const passkeys = usePasskeys();
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<PasskeyInfo | null>(null);
  const heading = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" });
  const { passkeys: list = [], origin = null } = passkeys.data ?? {};
  const works = passkeysWorkHere(origin);
  const add = useAddLabel();
  const { setApp } = useSystemMutations();
  // Passkeys wait for the address of the app only: here it is, one tap is enough.
  const address =
    passkeys.data && origin === null && user.role === "ADMIN" && passkeysPossibleAt(window.location)
      ? window.location.origin
      : null;
  const full = list.length >= PASSKEY_LIMIT;
  const reason =
    passkeys.data === undefined || works
      ? null
      : origin === null
        ? t("passkeys.noAddress")
        : browserSupportsWebAuthn()
          ? t("passkeys.otherAddress", { address: origin })
          : t("passkeys.noBrowser");
  return (
    <Section title={t("passkeys.title")} hint={t("passkeys.hint")}>
      <FormError message={passkeys.error ? errorMessage(t, passkeys.error) : null} />
      {passkeys.isPending ? <p role="status">{t("common.loading")}</p> : null}
      <div ref={heading} tabIndex={-1} className="flex max-w-xl flex-col gap-3 outline-none">
        {list.length > 0 ? (
          <ul className="flex flex-col">
            {list.map((passkey) => (
              <li
                key={passkey.id}
                className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b py-2"
              >
                <div className="flex min-w-0 flex-1 basis-56 flex-col gap-0.5">
                  <span className="name-wrap font-medium">{passkey.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {[
                      t("passkeys.since", { date: date.format(new Date(passkey.createdAt)) }),
                      passkey.lastUsedAt
                        ? t("passkeys.used", { date: date.format(new Date(passkey.lastUsedAt)) })
                        : t("passkeys.neverUsed"),
                    ].join(" · ")}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="plain"
                  tone="quiet"
                  aria-label={t("passkeys.deleteNamed", { name: passkey.name })}
                  onClick={() => {
                    setDeleting(passkey);
                  }}
                >
                  {t("passkeys.delete")}
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {reason && address === null ? (
          <p className="text-sm text-muted-foreground">{reason}</p>
        ) : null}
        {address === null ? null : (
          <div className="flex flex-col items-start gap-2">
            <p className="text-sm text-muted-foreground">
              {t("passkeys.setAddressHint", { address })}
            </p>
            <FormError message={setApp.error ? errorMessage(t, setApp.error) : null} />
            <Button
              type="button"
              variant="secondary"
              loading={setApp.isPending}
              onClick={() => {
                setApp.mutate(
                  { publicUrl: address },
                  {
                    onSuccess: () => {
                      void queryClient.invalidateQueries({ queryKey: PASSKEYS_KEY });
                      void queryClient.invalidateQueries({ queryKey: AUTH_OPTIONS_KEY });
                    },
                  },
                );
              }}
            >
              {t("passkeys.setAddress")}
            </Button>
          </div>
        )}
        {works && full ? (
          <p className="text-sm text-muted-foreground">
            {t("passkeys.full", { max: PASSKEY_LIMIT })}
          </p>
        ) : null}
        {works && !full ? (
          <div>
            <Button
              ref={addButton}
              type="button"
              variant="secondary"
              onClick={() => {
                setAdding(true);
              }}
            >
              <ScanFaceIcon aria-hidden="true" />
              {add}
            </Button>
          </div>
        ) : null}
      </div>
      {adding ? (
        <AddDialog
          onClose={() => {
            setAdding(false);
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteDialog
          passkey={deleting}
          // After deleting, the row is gone with its button.
          returnFocus={() => addButton.current ?? heading.current}
          onClose={() => {
            setDeleting(null);
          }}
        />
      ) : null}
    </Section>
  );
}

/** "Face ID einrichten" where the device is known, else "Passkey anlegen". */
function useAddLabel(): string {
  const { t } = useTranslation();
  const way = wayHere();
  return way === "passkey"
    ? t("passkeys.add")
    : t("passkeys.addWith", { way: t(`passkeys.way.${way}`) });
}

function AddDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { add } = usePasskeyMutations();
  const [name, setName] = useState(() => deviceName(navigator.userAgent, ""));
  const [password, setPassword] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const ready = name.trim() !== "" && password !== "";
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={useAddLabel()}
      description={t("passkeys.addHow")}
      initialFocus={field}
      submitLabel={t("passkeys.next")}
      disabled={!ready}
      pending={add.isPending}
      error={add.error ? passkeyError(t, add.error) : null}
      onSubmit={() => {
        if (ready) add.mutate({ name: name.trim(), password }, { onSuccess: onClose });
      }}
    >
      <FormField
        ref={field}
        label={t("passkeys.name")}
        hint={t("passkeys.nameHint")}
        maxLength={PASSKEY_NAME_MAX}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
      <FormField
        label={t("passkeys.password")}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => {
          setPassword(event.target.value);
        }}
      />
    </FormDialog>
  );
}

function DeleteDialog({
  passkey,
  returnFocus,
  onClose,
}: {
  passkey: PasskeyInfo;
  returnFocus: () => HTMLElement | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { remove } = usePasskeyMutations();
  const [password, setPassword] = useState("");
  const field = useRef<HTMLInputElement>(null);
  return (
    <FormDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t("passkeys.deleteTitle", { name: passkey.name })}
      description={t("passkeys.deleteHow")}
      initialFocus={field}
      returnFocus={returnFocus}
      submitLabel={t("passkeys.delete")}
      danger
      disabled={password === ""}
      pending={remove.isPending}
      error={remove.error ? errorMessage(t, remove.error) : null}
      onSubmit={() => {
        if (password !== "") remove.mutate({ id: passkey.id, password }, { onSuccess: onClose });
      }}
    >
      <FormField
        ref={field}
        label={t("passkeys.password")}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(event) => {
          setPassword(event.target.value);
        }}
      />
    </FormDialog>
  );
}
