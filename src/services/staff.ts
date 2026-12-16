import type {
  PublicServiceBootstrap,
  StaffCounter,
  StaffQueueSnapshot,
} from "../app/staff";
import { apiRequest } from "./api";

export function getStaffCounters() {
  return apiRequest<{ counters: StaffCounter[] }>("/staff/counters");
}

export function getStaffCounterQueues(counterId: number) {
  return apiRequest<StaffQueueSnapshot>(`/staff/counters/${counterId}/queues`);
}

export function callNextQueue(counterId: number, serviceGroupId: number | null) {
  return apiRequest(`/staff/counters/${counterId}/call-next`, {
    method: "POST",
    body: JSON.stringify({ service_group_id: serviceGroupId }),
  });
}

export function performStaffQueueAction(
  queueId: number,
  action: "recall" | "start" | "hold" | "resume" | "complete" | "no-show",
) {
  return apiRequest(`/staff/queues/${queueId}/${action}`, { method: "POST" });
}

export function getTransferServices() {
  return apiRequest<PublicServiceBootstrap>("/public/bootstrap");
}

export type StaffTransferPayload = {
  destination_service_id: number;
  transfer_mode: "express" | "standard";
  transfer_reason: string;
  handover_note: string;
};

export function transferStaffQueue(queueId: number, payload: StaffTransferPayload) {
  return apiRequest(`/staff/queues/${queueId}/transfer`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
