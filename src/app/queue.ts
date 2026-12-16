export type QueueStatus =
  | "waiting"
  | "called"
  | "serving"
  | "on_hold"
  | "completed"
  | "no_show"
  | "cancelled";

const STATUS_LABELS: Record<QueueStatus, string> = {
  waiting: "Waiting",
  called: "Called",
  serving: "Being served",
  on_hold: "On hold",
  completed: "Completed",
  no_show: "No-show",
  cancelled: "Cancelled",
};

export function queueStatusLabel(status: QueueStatus | string): string {
  return status in STATUS_LABELS
    ? STATUS_LABELS[status as QueueStatus]
    : "Unknown status";
}

export function queueStatusClass(status: QueueStatus | string): string {
  return `status-badge status-badge--${status.replace(/[^a-z0-9_-]/gi, "")}`;
}
