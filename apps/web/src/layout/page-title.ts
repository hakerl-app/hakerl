import { createContext, use, useEffect } from "react";

export interface PageTitle {
  title: string;
  /**
   * A line below the title, where it says something: the project an archive belongs to, the
   * project of a task. There is no line above the title (V21).
   */
  sub?: string;
  /** The name of the browser tab when it should say more than the title, e.g. which project. */
  tab?: string;
}

/** Lets a page with a dynamic name (a project) set the header title while it is shown. */
export const PageTitleContext = createContext<(title: PageTitle | null) => void>(() => undefined);

export function usePageTitle(title: string | undefined, sub?: string, tab?: string): void {
  const setPageTitle = use(PageTitleContext);
  useEffect(() => {
    if (title === undefined) return;
    setPageTitle({ title, ...(sub ? { sub } : {}), ...(tab === undefined ? {} : { tab }) });
    return () => {
      setPageTitle(null);
    };
  }, [setPageTitle, title, sub, tab]);
}
