import { apiRequest } from "./api";

export type ServiceGroupRecord = {
  id: number;
  prefix: string;
  service_group_name: string;
  display_name: string;
  slug: string;
  color_hex: string;
  wait_sla_minutes: number;
  is_active: boolean;
  created_at: string;
};

export type ServiceRecord = {
  id: number;
  service_name: string;
  display_name: string;
  service_group_id: number;
  service_group_name: string;
  service_group_display_name: string;
  is_active: boolean;
  created_at: string;
};

export type CounterRecord = {
  id: number;
  counter_name: string;
  display_name: string;
  is_active: boolean;
  service_group_ids: number[];
  created_at: string;
};

export type StaffRecord = {
  id: number;
  username: string;
  display_name: string;
  role: string;
  survey_url: string | null;
  is_active: boolean;
  counter_ids: number[];
  created_at: string;
};

export type ManagementSnapshot = {
  service_groups: ServiceGroupRecord[];
  services: ServiceRecord[];
  counters: CounterRecord[];
  staff: StaffRecord[];
};

export type SuperAdminSettings = {
  "app.timezone": string;
  "queue.registration_enabled": boolean;
  "queue.number_padding": number;
  "queue.operating_hours_enabled": boolean;
  "queue.open_time": string;
  "queue.close_time": string;
  "queue.operating_days": string[];
  "queue.closed_dates": string[];
  "branding.organisation_name": string;
  "branding.logo_key": string;
  "branding.heading": string;
  "branding.description": string;
  "branding.footer_text": string;
  "notifications.chime_key": string;
};

export function getManagement() {
  return apiRequest<ManagementSnapshot>("/su/management");
}

export function createServiceGroup(body: {
  prefix: string;
  display_name: string;
  slug: string;
  color_hex: string;
  wait_sla_minutes: number;
}) {
  return apiRequest<{ created: true; id: number }>("/su/service-groups", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateServiceGroup(id: number, body: Partial<{
  prefix: string;
  display_name: string;
  slug: string;
  color_hex: string;
  wait_sla_minutes: number;
  is_active: boolean;
}>) {
  return apiRequest<{ updated: true; id: number }>(`/su/service-groups/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deactivateServiceGroup(id: number) {
  return apiRequest<{ deactivated: true; id: number }>(`/su/service-groups/${id}`, { method: "DELETE" });
}

export function createService(body: { display_name: string; service_group_id: number }) {
  return apiRequest<{ created: true; id: number }>("/su/services", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateService(id: number, body: Partial<{
  display_name: string;
  service_group_id: number;
  is_active: boolean;
}>) {
  return apiRequest<{ updated: true; id: number }>(`/su/services/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deactivateService(id: number) {
  return apiRequest<{ deactivated: true; id: number }>(`/su/services/${id}`, { method: "DELETE" });
}

export function createCounter(body: {
  counter_name: string;
  display_name: string;
  service_group_ids: number[];
}) {
  return apiRequest<{ created: true; id: number }>("/su/counters", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateCounter(id: number, body: Partial<{
  counter_name: string;
  display_name: string;
  service_group_ids: number[];
  is_active: boolean;
}>) {
  return apiRequest<{ updated: true; id: number }>(`/su/counters/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deactivateCounter(id: number) {
  return apiRequest<{ deactivated: true; id: number }>(`/su/counters/${id}`, { method: "DELETE" });
}

export function createStaff(body: {
  username: string;
  display_name: string;
  password: string;
  counter_ids: number[];
  survey_url: string | null;
}) {
  return apiRequest<{ created: true; id: number; username: string; counter_ids: number[] }>("/su/staff", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateStaff(id: number, body: Partial<{
  username: string;
  display_name: string;
  password: string;
  counter_ids: number[];
  survey_url: string | null;
  is_active: boolean;
}>) {
  return apiRequest<{ updated: true; id: number; username: string; is_active: boolean; counter_ids: number[] }>(`/su/staff/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
}

export function deactivateStaff(id: number) {
  return apiRequest<{ deactivated: true; id: number }>(`/su/staff/${id}`, { method: "DELETE" });
}

export function getSuperAdminSettings() {
  return apiRequest<{ settings: SuperAdminSettings }>("/su/settings");
}

export function updateSuperAdminSettings(settings: SuperAdminSettings) {
  return apiRequest<{ updated: true; keys: string[] }>("/su/settings", {
    method: "PATCH",
    body: JSON.stringify({ settings }),
  });
}
