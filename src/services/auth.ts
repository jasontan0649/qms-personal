import { apiRequest } from "./api";

export type LoginCredentials = {
  username: string;
  password: string;
};

export type StaffAssignedCounter = {
  id: number;
  display_name: string;
};

export type StaffSession = {
  authenticated: true;
  user: {
    id: number;
    username: string;
    display_name: string;
    role: string;
    counters: StaffAssignedCounter[];
  };
};

export type SuperAdminSession = {
  authenticated: true;
  user: {
    id: number;
    username: string;
    display_name: string;
    role: "super_admin";
  };
};

export function staffLogin(credentials: LoginCredentials) {
  return apiRequest<StaffSession>("/staff/login", {
    method: "POST",
    body: JSON.stringify(credentials),
  });
}

export function getStaffSession() {
  return apiRequest<StaffSession>("/staff/me");
}

export function staffLogout() {
  return apiRequest<void>("/staff/logout", { method: "POST" });
}

export function superAdminLogin(credentials: LoginCredentials) {
  return apiRequest<SuperAdminSession>("/su/login", {
    method: "POST",
    body: JSON.stringify(credentials),
  });
}

export function getSuperAdminSession() {
  return apiRequest<SuperAdminSession>("/su/me");
}

export function superAdminLogout() {
  return apiRequest<void>("/su/logout", { method: "POST" });
}
