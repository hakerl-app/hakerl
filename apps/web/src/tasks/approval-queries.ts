import type {
  ApprovalInfo,
  AskApprovalRequest,
  DecideApprovalRequest,
  WaitingApproval,
} from "@hakerl/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";

import { refreshLists, VIEWS_KEY } from "./queries";

// Approvals (D13): the requests of a task, and those that wait for the current user. The keys
// lie under those of the task and of the views: whatever refreshes them refreshes these too.

const approvalsKey = (taskId: string) => ["task", taskId, "approvals"] as const;
export const WAITING_APPROVALS_KEY = [...VIEWS_KEY, "approvals"] as const;

export function useApprovals(taskId: string) {
  return useQuery({
    queryKey: approvalsKey(taskId),
    queryFn: () => api<ApprovalInfo[]>(`/tasks/${taskId}/approvals`),
  });
}

/** What waits for the current user's word, for "Mein Tag". */
export function useWaitingApprovals() {
  return useQuery({
    queryKey: WAITING_APPROVALS_KEY,
    queryFn: () => api<WaitingApproval[]>("/approvals/waiting"),
  });
}

/** Every change answers with all approvals of the task. */
export function useApprovalMutations(taskId: string, projectId: string) {
  const queryClient = useQueryClient();
  const onSuccess = (approvals: ApprovalInfo[]) => {
    queryClient.setQueryData(approvalsKey(taskId), approvals);
    return refreshLists(queryClient, projectId);
  };
  // Somebody was a moment faster (decided, withdrawn, asked): show how it stands now.
  const onError = () => queryClient.invalidateQueries({ queryKey: approvalsKey(taskId) });
  return {
    ask: useMutation({
      mutationFn: (body: AskApprovalRequest) =>
        api<ApprovalInfo[]>(`/tasks/${taskId}/approvals`, { method: "POST", body }),
      onSuccess,
      onError,
    }),
    decide: useMutation({
      mutationFn: ({ id, ...body }: DecideApprovalRequest & { id: string }) =>
        api<ApprovalInfo[]>(`/approvals/${id}/decision`, { method: "POST", body }),
      onSuccess,
      onError,
    }),
    withdraw: useMutation({
      mutationFn: (id: string) =>
        api<ApprovalInfo[]>(`/approvals/${id}/withdraw`, { method: "POST" }),
      onSuccess,
      onError,
    }),
  };
}
