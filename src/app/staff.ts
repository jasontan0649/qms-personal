import type { QueueStatus } from "./queue";

export type StaffCounter = {
  id: number;
  counter_name: string;
  display_name: string;
  service_group_count: number;
};

export type StaffQueue = {
  id: number;
  student_id: string;
  queue_number: string;
  queue_date: string;
  status: Extract<QueueStatus, "waiting" | "called" | "serving" | "on_hold">;
  priority_level: number;
  arrival_at: string;
  current_queue_entered_at: string;
  called_at: string | null;
  started_at: string | null;
  on_hold_from_status: "called" | "serving" | null;
  current_service_id: number | null;
  service_name: string | null;
  service_group_id: number;
  service_group_name: string;
  service_group_slug: string;
  service_group_color: string;
  current_counter_id: number | null;
  counter_name: string | null;
};

export type StaffServiceGroup = {
  id: number;
  display_name: string;
  slug: string;
  prefix: string;
  color_hex: string;
  is_active: number;
  waiting_count: number;
};

export type StaffQueueSnapshot = {
  counter: {
    id: number;
    counter_name: string;
    display_name: string;
  };
  business_date: string;
  timezone: string;
  service_groups: StaffServiceGroup[];
  waiting: StaffQueue[];
  called: StaffQueue[];
  serving: StaffQueue[];
  on_hold: StaffQueue[];
};

export type StaffTransferService = {
  id: number;
  display_name: string;
  service_group_id: number;
  prefix: string;
  service_group_name: string;
};

export type PublicServiceBootstrap = {
  groups: Array<{ id: number; display_name: string; slug: string; color_hex: string }>;
  services: StaffTransferService[];
};

export type StaffLiveStatus = "connecting" | "connected" | "reconnecting" | "offline";

export function formatStaffTime(value: string | null | undefined, timeZone: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    }).format(date);
  } catch {
    return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
}

export function formatStaffDate(value: string): string {
  const parts = value.split("-").map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part))) return value;
  const [year, month, day] = parts;
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}
