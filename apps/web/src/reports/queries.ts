import type {
  CustomerOverview,
  CustomerPage,
  ViewTask,
  WeekReport,
  WeekReportQuery,
  Workload,
  WorkloadTasksQuery,
} from "@hakerl/shared";
import { keepPreviousData, skipToken, useQuery } from "@tanstack/react-query";

import { api } from "@/api/client";
import { VIEWS_KEY } from "@/tasks/queries";

/** Below the views: whatever asks those anew after a change of a task asks the reports too. */
export const REPORTS_KEY = [...VIEWS_KEY, "reports"] as const;

export function useCustomerOverview() {
  return useQuery({
    queryKey: [...REPORTS_KEY, "customers"],
    queryFn: () => api<CustomerOverview[]>("/reports/customers"),
  });
}

export function useCustomerPage(id: string) {
  return useQuery({
    queryKey: [...REPORTS_KEY, "customers", id],
    queryFn: () => api<CustomerPage>(`/reports/customers/${id}`),
  });
}

export function useWorkload() {
  return useQuery({
    queryKey: [...REPORTS_KEY, "workload"],
    queryFn: () => api<Workload>("/reports/workload"),
  });
}

/** The tasks behind one cell of the workload; nothing is asked while none is chosen. */
export function useWorkloadTasks(cell: WorkloadTasksQuery | null) {
  return useQuery({
    queryKey: [...REPORTS_KEY, "workload", cell?.userId, cell?.cell],
    queryFn: cell
      ? () => api<ViewTask[]>(`/reports/workload/tasks?${new URLSearchParams(cell).toString()}`)
      : skipToken,
  });
}

/** The report of a week (D12); the last one stays in sight while another is on its way. */
export function useWeekReport(query: WeekReportQuery) {
  return useQuery({
    queryKey: [...REPORTS_KEY, "week", query.week, query.scope],
    queryFn: () =>
      api<WeekReport>(
        `/reports/week?${new URLSearchParams({ week: query.week, scope: query.scope }).toString()}`,
      ),
    placeholderData: keepPreviousData,
  });
}
