import type { FolderInfo } from "@hakerl/shared";
import { FolderCogIcon, ListPlusIcon, PencilIcon, SquareKanbanIcon } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { type ReactElement, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { FormField } from "@/components/form-field";
import { FormDialog } from "@/components/ui/dialog";
import { useFieldErrors } from "@/lib/use-field-errors";

import { newInFolder } from "./folder-paths";
import { useFolderMutations } from "./queries";

const ITEM =
  "flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md px-3 font-medium select-none focus-visible:-outline-offset-2 data-highlighted:bg-well";

/**
 * The menu of a folder in the sidebar (V63): a new project or list right in it, its name, and
 * the page of all folders. The trigger is the button "…" of the row, or, while the folder is
 * empty, the button that says what to do.
 */
export function FolderMenu({
  folder,
  trigger,
  onNavigate,
}: {
  folder: FolderInfo;
  /** The button that opens the menu; it gets the props of the trigger. */
  trigger: ReactElement;
  /** Called when an entry leads to another page (closes the drawer on phones). */
  onNavigate?: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const [renaming, setRenaming] = useState(false);
  // An entry that leads to a page, or the dialog, takes the keyboard: the focus is not pulled
  // back to the trigger then.
  const handedOn = useRef(false);
  const button = useRef<HTMLElement | null>(null);
  const location = useLocation();
  // A link to the page shown changes nothing there: the focus goes back to the trigger.
  const go = (to: string) => {
    handedOn.current = to !== location.pathname + location.search;
    onNavigate?.();
  };
  const link = (to: string, Icon: typeof SquareKanbanIcon, label: string) => (
    <DropdownMenu.Item asChild className={ITEM}>
      <Link
        to={to}
        onClick={() => {
          go(to);
        }}
      >
        <Icon aria-hidden="true" className="size-4.5" />
        {label}
      </Link>
    </DropdownMenu.Item>
  );
  return (
    <>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger
          asChild
          ref={(element) => {
            button.current = element;
          }}
        >
          {trigger}
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content
            align="end"
            sideOffset={4}
            onCloseAutoFocus={(event) => {
              if (!handedOn.current) return;
              handedOn.current = false;
              event.preventDefault();
            }}
            // Above the drawer of the phone, which is a dialog.
            className="z-[60] flex max-w-72 min-w-56 flex-col rounded-lg border bg-card p-1.5 text-foreground shadow-float"
          >
            {link(newInFolder("project", folder.id), SquareKanbanIcon, t("folders.newProjectHere"))}
            {link(newInFolder("list", folder.id), ListPlusIcon, t("folders.newListHere"))}
            <DropdownMenu.Item
              className={ITEM}
              onSelect={() => {
                handedOn.current = true;
                // On a phone the drawer closes first, as for every window it opens.
                onNavigate?.();
                setRenaming(true);
              }}
            >
              <PencilIcon aria-hidden="true" className="size-4.5" />
              {t("folders.rename")}
            </DropdownMenu.Item>
            {link("/folders", FolderCogIcon, t("folders.manage"))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <RenameFolderDialog
        folder={folder}
        open={renaming}
        onOpenChange={setRenaming}
        returnFocus={() => button.current}
      />
    </>
  );
}

/** The dialog behind "Umbenennen": the name of the folder, filled in. */
function RenameFolderDialog({
  folder,
  open,
  onOpenChange,
  returnFocus,
}: {
  folder: FolderInfo;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation();
  const { update } = useFolderMutations();
  const [name, setName] = useState(folder.name);
  // Each opening starts from the stored name (set while rendering, as React advises).
  const [openedWith, setOpenedWith] = useState(false);
  if (open !== openedWith) {
    setOpenedWith(open);
    if (open) setName(folder.name);
  }
  // The main button is never switched off in advance: a click says at the field what is missing.
  const { form, errors, check, clear } = useFieldErrors<"name">();
  const change = (next: boolean) => {
    if (!next) {
      check({});
      update.reset();
    }
    onOpenChange(next);
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={change}
      formRef={form}
      title={t("folders.renameTitle")}
      submitLabel={t("folders.save")}
      pending={update.isPending}
      error={update.error ? errorMessage(t, update.error) : null}
      returnFocus={returnFocus}
      onSubmit={() => {
        const wanted = name.trim();
        if (!check({ name: !wanted && t("validation.name") })) return;
        if (wanted === folder.name) {
          change(false);
          return;
        }
        update.mutate(
          { id: folder.id, changes: { name: wanted } },
          {
            onSuccess: () => {
              change(false);
            },
          },
        );
      }}
    >
      <FormField
        label={t("folders.renameField")}
        name="folder-name"
        autoComplete="off"
        required
        maxLength={60}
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
