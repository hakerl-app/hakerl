import { useParams } from "react-router";

import { TaskView } from "./task-view";

/** A task called by its address (typed, shared, reloaded in a new tab): a page of its own. */
export function TaskPage() {
  const { taskId = "" } = useParams();
  return <TaskView taskId={taskId} />;
}
