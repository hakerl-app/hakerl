import { useQueryClient } from "@tanstack/react-query";
import { XIcon } from "lucide-react";
import { Dialog } from "radix-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { matchPath, matchRoutes, type RouteObject, useLocation, useRoutes } from "react-router";

import { errorMessage } from "@/auth/error-message";
import { PasskeyOffer } from "@/auth/passkey-offer";
import { useUser } from "@/auth/user-context";
import { Button } from "@/components/ui/button";
import { giveFocus } from "@/lib/give-focus";
import { NotificationBell } from "@/notifications/bell";
import { useReadFollowedNotification } from "@/notifications/followed";
import { syncPushOnStart } from "@/notifications/push";
import { StreakProvider } from "@/effects/streak-provider";
import { CommandPalette } from "@/search/command-palette";
import { HeaderSearch } from "@/search/header-search";
import { QuickAddDialog } from "@/tasks/quick-add";
import { CaptureDialog } from "@/ai/capture-dialog";
import { HandoverDialog } from "@/ai/handover-dialog";
import { useLiveUpdates } from "@/live/use-live-updates";
import { offlineFor } from "@/offline/offline";
import { OfflineBar } from "@/offline/offline-bar";
import { taskPanelOf } from "@/tasks/task-location";
import { TaskPanel } from "@/tasks/task-panel";
import { Backdrop } from "@/theme/backdrop";
import { PageEdge } from "@/theme/page-edge";

import { BottomBar } from "./bottom-bar";
import { Header } from "./header";
import { DockSlotContext } from "./dock-slot";
import { HeaderSlotContext } from "./header-slot";
import { KeptPage } from "./kept-page";
import { type Notice, Notices } from "./notices";
import { type PageTitle, PageTitleContext } from "./page-title";
import { routeHandleOf } from "./route-handle";
import {
  CaptureContext,
  type CaptureOptions,
  CommandPaletteContext,
  HistoryStepContext,
  NoticesContext,
  PanelTitleContext,
  QuickAddContext,
} from "./shell-context";
import { useShortcuts } from "./shortcuts";
import { Sidebar } from "./sidebar";
import { UndoNotice } from "./undo";
import { type ShownOffer, UndoContext, type UndoOffer } from "./undo-context";
import { usePageScroll } from "./use-page-scroll";

interface AppShellProps {
  /** The pages inside the layout, with paths relative to "/". */
  pages: RouteObject[];
}

/**
 * The signed-in part of the app: the base layout with the page, and over it the task that is
 * open in the panel (U1).
 *
 * A task opened from a board, a list or a view has the address of the task, but the page it
 * was opened from stays on screen behind the panel, untouched: layout and page are drawn for
 * that page, not for the address. They are always drawn through the same route, so opening
 * and closing the panel builds nothing anew behind it: filter, scroll position and what was
 * typed stay as they were.
 */
export function AppShell({ pages }: AppShellProps) {
  const { t } = useTranslation();
  const location = useLocation();
  // A notification is read when the user arrives where it leads; here the address is real.
  useReadFollowedNotification();
  // Changes of others appear without loading the page again (D6).
  useLiveUpdates();
  // A device signed up for push is made known again for this session (D5).
  useEffect(() => {
    void syncPushOnStart();
  }, []);
  // With "Offline-Nutzung" on, what this user works with is kept on the device (H2).
  const queryClient = useQueryClient();
  const user = useUser();
  useEffect(() => {
    offlineFor(queryClient, user);
  }, [queryClient, user]);
  const panel = taskPanelOf(location);
  const layout = useMemo<RouteObject[]>(
    () => [{ path: "*", element: <Layout pages={pages} /> }],
    [pages],
  );
  // The name of the task in the panel, for the browser tab; the header writes it.
  const [panelTitle, setPanelTitle] = useState<string | null>(null);
  // Messages that stay on the page until they are closed.
  const [notices, setNotices] = useState<readonly Notice[]>([]);
  const nextNotice = useRef(0);
  const notify = useCallback((text: string) => {
    nextNotice.current += 1;
    const id = nextNotice.current;
    setNotices((current) => [...current, { id, text }]);
  }, []);
  // The way back from what was just done (V52): one at a time, a new one replaces it.
  const [offer, setOffer] = useState<ShownOffer | null>(null);
  // The same offer for steps that run before the next render.
  const standing = useRef<ShownOffer | null>(null);
  const undo = useMemo(
    () => ({
      offer: (next: UndoOffer) => {
        nextNotice.current += 1;
        standing.current = { ...next, id: nextNotice.current };
        setOffer(standing.current);
      },
      take: (key: string) => {
        const current = standing.current;
        if (current?.key !== key) return null;
        standing.current = null;
        setOffer(null);
        return current;
      },
    }),
    [],
  );
  return (
    <NoticesContext value={notify}>
      <StreakProvider>
        <UndoContext value={undo}>
          <HistoryStepContext value={location.key}>
            <PanelTitleContext value={panel ? panelTitle : null}>
              <KeptPage routes={layout} location={location} background={panel?.background} />
            </PanelTitleContext>
          </HistoryStepContext>
          {panel ? (
            <TaskPanel
              taskId={panel.taskId}
              background={panel.background}
              onTitle={setPanelTitle}
            />
          ) : null}
          <Notices
            notices={notices}
            onDismiss={(id) => {
              setNotices((current) => current.filter((notice) => notice.id !== id));
            }}
          >
            {offer ? (
              <UndoNotice
                key={offer.id}
                offer={offer}
                onClose={() => {
                  if (standing.current?.id === offer.id) standing.current = null;
                  setOffer((current) => (current?.id === offer.id ? null : current));
                }}
                onFailed={(error) => {
                  notify(t("notices.undoFailed", { reason: errorMessage(t, error) }));
                }}
              />
            ) : null}
          </Notices>
        </UndoContext>
      </StreakProvider>
    </NoticesContext>
  );
}

/**
 * Base layout (Phase 0): sidebar and header around the page content.
 * From 768px the sidebar is a fixed column; below that it is a drawer opened from the header,
 * and the four places used most stand in a bar at the lower edge (H1).
 * Everything in here sees the page shown as "the location", also behind an open task.
 */
function Layout({ pages }: AppShellProps) {
  const user = useUser();
  const { t } = useTranslation();
  const location = useLocation();
  const page = useRoutes(pages);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const newTaskButtonRef = useRef<HTMLButtonElement>(null);
  // A control on the page that asked for the quick entry, e.g. in an empty view.
  const quickAddOpener = useRef<HTMLElement | null>(null);
  const openQuickAdd = useCallback(() => {
    // Where a click does not focus a button (Safari), the page itself holds the focus: that
    // is no control to return to, the button in the menu is.
    const active = document.activeElement;
    quickAddOpener.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
    setQuickAddOpen(true);
  }, []);
  // "Aufgaben aus Text oder Bild" (K12, K13): what it opened with, or null while closed.
  const [capture, setCapture] = useState<(CaptureOptions & { time: number }) | null>(null);
  const captureOpener = useRef<HTMLElement | null>(null);
  const openCapture = useCallback((options: CaptureOptions = {}) => {
    const active = document.activeElement;
    captureOpener.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
    setCapture((current) => ({ ...options, time: (current?.time ?? 0) + 1 }));
  }, []);
  // "Übergabe" (K16), opened from the menu of the user in the sidebar; it lives here, so that
  // the drawer of the phone can close behind it.
  const [handingOver, setHandingOver] = useState(false);
  // The command search (V51): the text it opens with, or null while it is closed.
  const [palette, setPalette] = useState<string | null>(null);
  const openPalette = useCallback((text = "") => {
    setPalette(text);
  }, []);
  useShortcuts({ search: openPalette, newTask: openQuickAdd }, user.singleKeyShortcuts);
  const [pageTitle, setPageTitle] = useState<PageTitle | null>(null);
  // Where pages put their controls in the header (HeaderActions).
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  // Where pages put their line for something new on a phone, above the bottom bar (Dock).
  const [dockSlot, setDockSlot] = useState<HTMLElement | null>(null);
  const scrollArea = useRef<HTMLDivElement>(null);
  usePageScroll(scrollArea);
  // The project or list on screen, also on its archive and trash pages.
  const openProject = matchPath("/projects/:projectId/*", location.pathname);

  return (
    <CommandPaletteContext value={openPalette}>
      <div className="relative isolate flex min-h-dvh bg-background text-foreground max-md:h-dvh">
        <Backdrop />
        <PageEdge />
        <a
          href="#main"
          // The link moves the focus itself and leaves the address alone: "#main" would be a
          // step in the history that the router did not make.
          onClick={(event) => {
            event.preventDefault();
            // Focusing also brings the start of the content into sight.
            document.getElementById("main")?.focus();
          }}
          className="sr-only focus:not-sr-only focus:fixed focus:top-[calc(0.5rem+var(--inset-top))] focus:left-[calc(0.5rem+var(--inset-left))] focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:font-medium"
        >
          {t("app.skipToContent")}
        </a>

        <aside className="sticky top-0 hidden h-dvh w-[calc(15.5rem+var(--inset-left))] shrink-0 overflow-y-auto bg-side pt-(--inset-top) pb-(--inset-bottom) pl-(--inset-left) md:block print:hidden">
          <Sidebar
            newTaskRef={newTaskButtonRef}
            onNewTask={() => {
              setQuickAddOpen(true);
            }}
            onHandover={() => {
              setHandingOver(true);
            }}
          />
        </aside>

        <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-40 bg-black/50 md:hidden" />
            <Dialog.Content
              aria-describedby={undefined}
              // The drawer is opened from the header button (not a Dialog.Trigger), so focus has
              // to be sent back there explicitly when it closes.
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                menuButtonRef.current?.focus();
              }}
              className="fixed inset-y-0 left-0 z-50 w-[min(18rem+var(--inset-left),85vw)] overflow-y-auto bg-side pt-(--inset-top) pb-(--inset-bottom) pl-(--inset-left) shadow-float md:hidden"
            >
              <Dialog.Title className="sr-only">{t("nav.main")}</Dialog.Title>
              <Dialog.Close asChild>
                <Button
                  type="button"
                  variant="icon"
                  className="absolute top-[calc(1rem+var(--inset-top))] right-2"
                  aria-label={t("nav.closeMenu")}
                >
                  <XIcon aria-hidden="true" />
                </Button>
              </Dialog.Close>
              <Sidebar
                onNavigate={() => {
                  setDrawerOpen(false);
                }}
                onNewTask={() => {
                  // The quick entry takes the place of the menu.
                  setDrawerOpen(false);
                  setQuickAddOpen(true);
                }}
                onHandover={() => {
                  setDrawerOpen(false);
                  setHandingOver(true);
                }}
              />
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>

        <PasskeyOffer />

        {handingOver ? (
          <HandoverDialog
            onClose={() => {
              setHandingOver(false);
            }}
          />
        ) : null}

        {capture ? (
          <CaptureDialog
            key={capture.time}
            image={capture.image ?? null}
            openProjectId={
              capture.projectId === undefined
                ? openProject?.params.projectId
                : (capture.projectId ?? undefined)
            }
            onClose={() => {
              setCapture(null);
              // Back to the control that asked, if it is still there; else to the page.
              const opener = captureOpener.current;
              captureOpener.current = null;
              window.setTimeout(() => {
                giveFocus(opener?.isConnected ? opener : document.getElementById("main"));
              }, 0);
            }}
          />
        ) : null}

        <QuickAddDialog
          open={quickAddOpen}
          onOpenChange={setQuickAddOpen}
          onCapture={(projectId) => {
            setQuickAddOpen(false);
            openCapture({ projectId });
          }}
          // On the page of a project or list the new task is meant for it (U3).
          openProjectId={openProject?.params.projectId}
          onReturnFocus={() => {
            // Back to the control on the page that asked, if it is still there.
            const opener = quickAddOpener.current;
            quickAddOpener.current = null;
            if (opener?.isConnected) {
              opener.focus();
              return;
            }
            // Else to the button in the sidebar; on phones it is hidden, there the menu button.
            const button = newTaskButtonRef.current;
            (button && button.offsetParent !== null ? button : menuButtonRef.current)?.focus();
          }}
        />

        <div className="flex min-w-0 flex-1 flex-col pt-(--inset-top)">
          {/*
          On a phone this part scrolls and the bar stands below it, so that the bar never
          covers anything. In a wide window it does not scroll: the window does.
        */}
          <div
            ref={scrollArea}
            data-page-scroll
            // The content keeps 16px and more to the side by itself: that counts into the room the
            // device needs there.
            // "relative": texts for screen readers and hidden inputs are placed out of the
            // flow. They have to belong to this area, or they would stay where the page began
            // and make the window longer than the screen.
            className="flex flex-1 flex-col pr-[max(0px,var(--inset-right)-1rem)] max-md:relative max-md:pl-[max(0px,var(--inset-left)-1rem)] max-md:min-h-0 max-md:overflow-y-auto"
          >
            <Header
              pageTitle={pageTitle}
              handle={routeHandleOf(matchRoutes(pages, location))}
              menuButtonRef={menuButtonRef}
              onOpenMenu={() => {
                setDrawerOpen(true);
              }}
              actions={
                <>
                  <HeaderSearch />
                  <NotificationBell />
                </>
              }
              actionsSlot={setHeaderSlot}
            />
            <OfflineBar />
            {/* The content starts on the left, below the title: one axis (V19). */}
            <main
              id="main"
              tabIndex={-1}
              className="flex-1 px-4 pt-1 pb-6 outline-none md:px-8 md:pb-10"
            >
              <PageTitleContext value={setPageTitle}>
                <HeaderSlotContext value={headerSlot}>
                  <DockSlotContext value={dockSlot}>
                    <QuickAddContext value={openQuickAdd}>
                      <CaptureContext value={openCapture}>{page}</CaptureContext>
                    </QuickAddContext>
                  </DockSlotContext>
                </HeaderSlotContext>
              </PageTitleContext>
            </main>
          </div>
          {/* The line for something new on a phone (V37): between the page and the bar. */}
          <div
            ref={setDockSlot}
            data-dock
            className="shrink-0 pt-1 pr-[calc(1rem+var(--inset-right))] pb-2 pl-[calc(1rem+var(--inset-left))] empty:hidden md:hidden"
          />
          <BottomBar />
        </div>
        {palette === null ? null : (
          <QuickAddContext value={openQuickAdd}>
            <CaptureContext value={openCapture}>
              <CommandPalette
                start={palette}
                onClose={() => {
                  setPalette(null);
                }}
              />
            </CaptureContext>
          </QuickAddContext>
        )}
      </div>
    </CommandPaletteContext>
  );
}
