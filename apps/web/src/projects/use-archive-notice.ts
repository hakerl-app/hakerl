import type { ProjectInfo } from "@hakerl/shared";
import { useEffect, useRef, useState } from "react";

/**
 * State of the notice at the top of a project page that says whether the project is archived
 * (C5). The notice takes the keyboard focus when that changes: the button that archived or
 * restored the project is gone by then.
 */
export function useArchiveNotice(project: ProjectInfo) {
  const box = useRef<HTMLDivElement>(null);
  const wanted = useRef(false);
  const [restored, setRestored] = useState(false);
  const archived = project.archivedAt !== null;
  useEffect(() => {
    if (!wanted.current) return;
    wanted.current = false;
    box.current?.focus();
  }, [archived]);
  /** Call when archiving or restoring starts: the notice takes the focus once it changed. */
  const expectChange = (change: "archived" | "restored") => {
    wanted.current = true;
    setRestored(change === "restored");
  };
  return { box, restored: restored && !archived, expectChange };
}
