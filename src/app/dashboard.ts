import type { QueueStatus } from "./queue";

export type PublicDashboardGroup = {
  id: number;
  prefix: string;
  display_name: string;
  slug: string;
  color_hex: string;
  waiting_count: number;
};

export type PublicDashboardQueue = {
  queue_number: string;
  status: Extract<QueueStatus, "waiting" | "called" | "serving">;
  priority_level: number;
  service_group_id: number;
  service_group_name: string;
  service_group_slug: string;
  prefix: string;
  color_hex: string;
  counter_name: string | null;
};

export type PublicDashboardSnapshot = {
  business_date: string;
  timezone: string;
  groups: PublicDashboardGroup[];
  called: PublicDashboardQueue[];
  waiting: PublicDashboardQueue[];
  generated_at: string;
};

export function formatDashboardDateTime(value: Date, timeZone: string): string {
  if (Number.isNaN(value.getTime())) return "";

  const options: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  };

  try {
    return new Intl.DateTimeFormat(undefined, options).format(value);
  } catch {
    return value.toLocaleString([], {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }
}
