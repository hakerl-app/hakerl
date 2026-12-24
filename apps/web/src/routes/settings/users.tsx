import {
  type AdminUser,
  type CreateUserRequest,
  type Language,
  type SharedProjectRef,
  type SystemRole,
  type UpdateUserRequest,
  type UserWithTemporaryPassword,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BanIcon,
  KeyRoundIcon,
  MailCheckIcon,
  MailWarningIcon,
  PlusIcon,
  ShieldOffIcon,
  Trash2Icon,
  UnlinkIcon,
  UnlockIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { api, ApiRequestError } from "@/api/client";
import { errorMessage } from "@/auth/error-message";
import { useUnlinkUserMicrosoft } from "@/auth/microsoft";
import { useResetTwoFactor } from "@/auth/two-factor";
import { useUser } from "@/auth/user-context";
import { Avatar } from "@/components/avatar";
import { CopyButton } from "@/components/copy-button";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { InlineName } from "@/components/inline-name";
import { Button } from "@/components/ui/button";
import { LanguageChoice } from "@/components/language-switch";
import { Segmented } from "@/components/ui/checkbox";
import {
  ConfirmDialog,
  Dialog,
  DialogActions,
  DialogClose,
  FormDialog,
} from "@/components/ui/dialog";
import { type MenuEntry, RowMenu } from "@/components/ui/menu";
import { Select, type SelectOption } from "@/components/ui/select";
import { useFieldErrors } from "@/lib/use-field-errors";

import { USERS_KEY } from "./query-keys";
import { Badge, Group, GroupRow, PageHead } from "./section";

/** The words of the question before blocking, taking the second factor off, or unlinking. */
const ASKING_WORDS = {
  block: {
    title: "settings.users.blockTitle",
    text: "settings.users.blockText",
    confirm: "settings.users.block",
  },
  twoFactor: {
    title: "settings.users.resetTwoFactorTitle",
    text: "settings.users.resetTwoFactorText",
    confirm: "settings.users.resetTwoFactorConfirm",
  },
  microsoft: {
    title: "settings.users.unlinkMicrosoftTitle",
    text: "settings.users.unlinkMicrosoftText",
    confirm: "settings.users.unlinkMicrosoftConfirm",
  },
} as const;

/**
 * Einstellungen → Benutzer (I1, admins only). The list comes first (V12): creating happens in
 * a dialog, the name is changed right in its row, the role with the select next to it, and
 * what is rarely needed stands in the menu of the row: resetting the password, blocking,
 * taking the second factor off, undoing the connection to a Microsoft account.
 */
export function UsersPage() {
  const { t } = useTranslation();
  const roles: SelectOption<SystemRole>[] = [
    { value: "MEMBER", label: t("settings.users.roleMember") },
    { value: "ADMIN", label: t("settings.users.roleAdmin") },
  ];
  const me = useUser();
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  /** Shown once after creating a user or resetting a password. */
  const [handover, setHandover] = useState<UserWithTemporaryPassword | null>(null);
  /** The blocked account whose deletion for good is being confirmed (I6). */
  const [deleting, setDeleting] = useState<AdminUser | null>(null);
  /** The account a question is open for: blocking it, or taking its second factor off. */
  const [asking, setAsking] = useState<{
    what: "block" | "twoFactor" | "microsoft";
    user: AdminUser;
  } | null>(null);
  // The menu a dialog was opened from: the focus goes back there when the dialog closes.
  const openedFrom = useRef<string | null>(null);
  const menus = useRef(new Map<string, HTMLButtonElement>());
  const createButton = useRef<HTMLButtonElement>(null);
  // Back to the menu of the row a dialog came from; else, or when the row is gone, to the
  // button "Benutzer anlegen".
  const backToMenu = () => menus.current.get(openedFrom.current ?? "") ?? createButton.current;

  const users = useQuery({ queryKey: USERS_KEY, queryFn: () => api<AdminUser[]>("/users") });
  const refresh = () => queryClient.invalidateQueries({ queryKey: USERS_KEY });
  const update = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateUserRequest }) =>
      api<AdminUser>(`/users/${id}`, { method: "PATCH", body: changes }),
    onSettled: refresh,
  });
  // Names change in their row; how that went is said there (V11), not above the page.
  const rename = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateUserRequest }) =>
      api<AdminUser>(`/users/${id}`, { method: "PATCH", body: changes }),
    onSettled: refresh,
  });
  const reset = useMutation({
    // The temporary password is shown once and not kept in the memory of requests.
    gcTime: 0,
    mutationFn: (id: string) =>
      api<UserWithTemporaryPassword>(`/users/${id}/reset-password`, { method: "POST" }),
    onSuccess: (result) => {
      setHandover(result);
      return refresh();
    },
  });
  const resetTwoFactor = useResetTwoFactor();
  const unlinkMicrosoft = useUnlinkUserMicrosoft();
  const failure =
    users.error ?? update.error ?? reset.error ?? resetTwoFactor.error ?? unlinkMicrosoft.error;

  const blocked = users.data?.filter((user) => user.disabled).length ?? 0;
  const entriesOf = (user: AdminUser): MenuEntry[] => [
    {
      label: t("settings.users.resetPassword"),
      icon: KeyRoundIcon,
      disabled: reset.isPending,
      // The focus goes back to the menu while the request runs, and stays there when it fails.
      onSelect: () => {
        openedFrom.current = user.id;
        reset.mutate(user.id);
      },
    },
    // For somebody who lost phone and codes; it signs that person out.
    ...(user.twoFactor
      ? [
          {
            label: t("settings.users.resetTwoFactor"),
            icon: ShieldOffIcon,
            handsOn: true,
            onSelect: () => {
              openedFrom.current = user.id;
              setAsking({ what: "twoFactor", user });
            },
          },
        ]
      : []),
    // For a person whose Microsoft account changed; the next sign-in connects anew (F2).
    ...(user.microsoft
      ? [
          {
            label: t("settings.users.unlinkMicrosoft"),
            icon: UnlinkIcon,
            handsOn: true,
            onSelect: () => {
              openedFrom.current = user.id;
              setAsking({ what: "microsoft", user });
            },
          },
        ]
      : []),
    ...(user.disabled
      ? [
          {
            label: t("settings.users.unblock"),
            icon: UnlockIcon,
            disabled: update.isPending,
            onSelect: () => {
              update.mutate({ id: user.id, changes: { disabled: false } });
            },
          },
          // Only a blocked account can be deleted for good (I6).
          {
            label: t("settings.users.delete"),
            icon: Trash2Icon,
            danger: true,
            handsOn: true,
            onSelect: () => {
              openedFrom.current = user.id;
              setDeleting(user);
            },
          },
        ]
      : [
          {
            label: t("settings.users.block"),
            icon: BanIcon,
            danger: true,
            // Nobody blocks the own account.
            disabled: user.id === me.id || update.isPending,
            handsOn: true,
            onSelect: () => {
              openedFrom.current = user.id;
              setAsking({ what: "block", user });
            },
          },
        ]),
  ];

  return (
    <div className="flex flex-col gap-4">
      <PageHead
        title={t("settings.users.title")}
        hint={
          users.data
            ? `${t("settings.users.count", { count: users.data.length })}, ${
                blocked === 0
                  ? t("settings.users.allActive")
                  : t("settings.users.blockedCount", { count: blocked })
              }`
            : undefined
        }
        action={
          <Button
            ref={createButton}
            type="button"
            onClick={() => {
              setCreating(true);
            }}
          >
            <PlusIcon aria-hidden="true" />
            {t("settings.users.create")}
          </Button>
        }
      />
      <FormError message={failure ? errorMessage(t, failure) : null} />
      {users.isPending ? <p role="status">{t("common.loading")}</p> : null}
      {users.data ? (
        <Group as="ul" label={t("settings.users.title")}>
          {users.data.map((user) => {
            const self = user.id === me.id;
            return (
              <GroupRow as="li" key={user.id}>
                <Avatar name={user.name} initials={user.initials} decorative />
                <div className="flex min-w-0 flex-1 basis-48 flex-col items-start gap-0.5">
                  <InlineName
                    value={user.name}
                    label={t("settings.renameLabel", { name: user.name })}
                    fieldLabel={t("settings.nameOf", { name: user.name })}
                    after={
                      self ? (
                        <span className="font-normal text-muted-foreground">
                          ({t("settings.users.you")})
                        </span>
                      ) : null
                    }
                    onSave={(name) => rename.mutateAsync({ id: user.id, changes: { name } })}
                  />
                  <span className="max-w-full name-wrap text-sm text-muted-foreground">
                    {user.email}
                  </span>
                  {/* Only what is not as usual carries a mark. */}
                  {user.disabled ||
                  user.mustChangePassword ||
                  user.lockedUntil ||
                  user.twoFactor ||
                  user.microsoft ? (
                    <span className="flex flex-wrap gap-1.5 pt-0.5">
                      {user.disabled ? (
                        <Badge tone="danger">{t("settings.users.disabled")}</Badge>
                      ) : null}
                      {user.mustChangePassword ? (
                        <Badge tone="accent">{t("settings.users.temporary")}</Badge>
                      ) : null}
                      {user.lockedUntil ? (
                        <Badge tone="danger">{t("settings.users.locked")}</Badge>
                      ) : null}
                      {user.twoFactor ? <Badge>{t("settings.users.twoFactor")}</Badge> : null}
                      {user.microsoft ? <Badge>{t("settings.users.microsoft")}</Badge> : null}
                    </span>
                  ) : null}
                </div>
                <div className="ml-auto flex items-center gap-1">
                  <Select
                    aria-label={t("settings.users.roleOf", { name: user.name })}
                    variant="row"
                    className="w-auto px-2 text-muted-foreground"
                    value={user.role}
                    // Nobody changes the own role. While a change is on its way the select
                    // is busy, not switched off: the focus stays on it.
                    disabled={self}
                    busy={update.isPending}
                    onValueChange={(role) => {
                      update.mutate({ id: user.id, changes: { role } });
                    }}
                    options={roles}
                  />
                  <RowMenu
                    ref={(button) => {
                      if (button) menus.current.set(user.id, button);
                      else menus.current.delete(user.id);
                    }}
                    label={t("settings.menuOf", { name: user.name })}
                    entries={entriesOf(user)}
                  />
                </div>
              </GroupRow>
            );
          })}
        </Group>
      ) : null}

      <CreateUserDialog
        open={creating}
        onOpenChange={setCreating}
        roles={roles}
        onCreated={(result) => {
          openedFrom.current = null;
          setHandover(result);
          void refresh();
        }}
      />
      <Dialog
        open={handover !== null}
        onOpenChange={(open) => {
          if (open) return;
          setHandover(null);
          reset.reset();
        }}
        title={t("settings.users.temporaryFor", { name: handover?.user.name ?? "" })}
        description={t(
          handover?.mail === "sent"
            ? "settings.users.temporaryHintMailed"
            : "settings.users.temporaryHint",
        )}
        returnFocus={backToMenu}
      >
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded-md bg-well px-3 py-2 font-mono text-md break-all select-all">
            {handover?.temporaryPassword}
          </code>
          <CopyButton
            value={handover?.temporaryPassword ?? ""}
            what={t("settings.users.password")}
          />
        </div>
        {/* Whether it is on its way by e-mail; else the admin hands it on (I1). */}
        {handover && handover.mail !== "off" ? (
          <p
            role={handover.mail === "failed" ? "alert" : "status"}
            className="flex items-start gap-2"
          >
            {handover.mail === "sent" ? (
              <MailCheckIcon aria-hidden="true" className="mt-0.5 size-4.5 shrink-0" />
            ) : (
              <MailWarningIcon aria-hidden="true" className="mt-0.5 size-4.5 shrink-0" />
            )}
            <span className="min-w-0 name-wrap">
              {t(
                handover.mail === "sent"
                  ? "settings.users.temporaryMailed"
                  : "settings.users.temporaryNotMailed",
                { email: handover.user.email },
              )}
            </span>
          </p>
        ) : null}
        <DialogActions>
          <DialogClose>{t("common.close")}</DialogClose>
        </DialogActions>
      </Dialog>
      <DeleteUserDialog
        user={deleting}
        onClose={() => {
          setDeleting(null);
        }}
        returnFocus={backToMenu}
      />
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
        title={t(ASKING_WORDS[asking?.what ?? "block"].title, { name: asking?.user.name ?? "" })}
        text={t(ASKING_WORDS[asking?.what ?? "block"].text, { name: asking?.user.name ?? "" })}
        confirmLabel={t(ASKING_WORDS[asking?.what ?? "block"].confirm)}
        pending={update.isPending || resetTwoFactor.isPending || unlinkMicrosoft.isPending}
        returnFocus={backToMenu}
        onConfirm={() => {
          if (!asking) return;
          const done = {
            onSettled: () => {
              setAsking(null);
            },
          };
          if (asking.what === "twoFactor") resetTwoFactor.mutate(asking.user.id, done);
          else if (asking.what === "microsoft") unlinkMicrosoft.mutate(asking.user.id, done);
          else update.mutate({ id: asking.user.id, changes: { disabled: true } }, done);
        }}
      />
    </div>
  );
}

/**
 * The deletion of a blocked account for good (I6): the admin types the name of the account.
 * A project that others see stops it; the dialog names those projects and where they get a
 * new owner.
 */
function DeleteUserDialog({
  user,
  onClose,
  returnFocus,
}: {
  user: AdminUser | null;
  onClose: () => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const { form, errors, check, clear } = useFieldErrors<"name">();
  const remove = useMutation({
    mutationFn: ({ id, typed }: { id: string; typed: string }) =>
      api<undefined>(`/users/${id}/delete`, { method: "POST", body: { name: typed } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: USERS_KEY }),
  });
  const close = () => {
    setName("");
    check({});
    remove.reset();
    onClose();
  };
  const shared =
    remove.error instanceof ApiRequestError && remove.error.code === "USER_HAS_SHARED_PROJECTS"
      ? sharedProjects(remove.error.details["projects"])
      : [];
  return (
    <FormDialog
      open={user !== null}
      onOpenChange={(open) => {
        if (!open) close();
      }}
      formRef={form}
      title={t("settings.users.deleteTitle", { name: user?.name ?? "" })}
      description={t("settings.users.deleteText")}
      submitLabel={t("settings.users.deleteConfirm")}
      danger
      pending={remove.isPending}
      error={remove.error && shared.length === 0 ? errorMessage(t, remove.error) : null}
      returnFocus={returnFocus}
      onSubmit={() => {
        if (!user) return;
        const typed = name.trim();
        const complete = check({
          name:
            typed === ""
              ? t("settings.users.deleteNameMissing")
              : typed !== user.name.trim() && t("settings.users.deleteNameWrong"),
        });
        if (!complete) return;
        remove.mutate({ id: user.id, typed }, { onSuccess: close });
      }}
    >
      {shared.length > 0 ? (
        <div role="alert" className="flex flex-col gap-1.5 rounded-lg border bg-card p-3">
          <p className="font-medium">{t("settings.users.deleteShared")}</p>
          <ul className="flex list-disc flex-col gap-0.5 pl-5">
            {shared.map((project) => (
              <li key={project.id} className="break-words">
                {project.name}
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">{t("settings.users.deleteSharedHint")}</p>
        </div>
      ) : null}
      <FormField
        label={t("settings.users.deleteName", { name: user?.name ?? "" })}
        name="delete-user-name"
        autoComplete="off"
        required
        error={errors.name}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          clear("name");
        }}
      />
    </FormDialog>
  );
}

/** The projects named by the refusal USER_HAS_SHARED_PROJECTS. */
function sharedProjects(value: unknown): SharedProjectRef[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { id, name } = entry as Record<string, unknown>;
    return typeof id === "string" && typeof name === "string" ? [{ id, name }] : [];
  });
}

/** The dialog for a new user: name, address and role. Hakerl makes the first password. */
function CreateUserDialog({
  open,
  onOpenChange,
  roles,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  roles: readonly SelectOption<SystemRole>[];
  onCreated: (result: UserWithTemporaryPassword) => void;
}) {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState<SystemRole>("MEMBER");
  // The account starts in the language of the admin; the user can change it (J8).
  const own = useUser().language;
  const [language, setLanguage] = useState<Language>(own);
  // The main button is never switched off in advance: a click says at the field what is missing.
  const { form, errors, check, clear } = useFieldErrors<"email" | "name">();
  const create = useMutation({
    // The temporary password in the answer is not kept in the memory of requests.
    gcTime: 0,
    mutationFn: (body: CreateUserRequest) =>
      api<UserWithTemporaryPassword>("/users", { method: "POST", body }),
  });
  const change = (next: boolean) => {
    if (!next) {
      // The next opening starts fresh.
      setEmail("");
      setName("");
      setRole("MEMBER");
      setLanguage(own);
      check({});
      create.reset();
    }
    onOpenChange(next);
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={change}
      formRef={form}
      title={t("settings.users.create")}
      submitLabel={t("settings.users.create")}
      pending={create.isPending}
      error={create.error ? errorMessage(t, create.error) : null}
      onSubmit={() => {
        const complete = check({
          name: !name.trim() && t("validation.name"),
          email: !email.trim() && t("validation.email"),
        });
        if (!complete) return;
        create.mutate(
          { email, name, role, language },
          {
            onSuccess: (result) => {
              change(false);
              onCreated(result);
            },
          },
        );
      }}
    >
      <FormField
        label={t("common.name")}
        name="new-user-name"
        autoComplete="off"
        required
        error={errors.name}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
          clear("name");
        }}
      />
      <FormField
        label={t("settings.users.email")}
        type="email"
        name="new-user-email"
        autoComplete="off"
        required
        error={errors.email}
        value={email}
        onChange={(event) => {
          setEmail(event.target.value);
          clear("email");
        }}
      />
      <div className="flex flex-col items-start gap-1.5">
        <span className="field-label">{t("settings.users.role")}</span>
        <Segmented
          name="new-user-role"
          aria-label={t("settings.users.role")}
          value={role}
          onValueChange={setRole}
          options={roles}
        />
      </div>
      <div className="flex flex-col items-start gap-1.5">
        <span className="field-label">{t("language.label")}</span>
        <LanguageChoice
          full
          name="new-user-language"
          value={language}
          onValueChange={setLanguage}
        />
      </div>
      <p className="text-sm text-muted-foreground">{t("settings.users.createHint")}</p>
    </FormDialog>
  );
}
