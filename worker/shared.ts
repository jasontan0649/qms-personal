import type { AuthBindings } from "./auth";

export const DEFAULT_TIME_ZONE = "Asia/Kuala_Lumpur";

export type PublicAssetKind = "logo" | "chime";

const PUBLIC_ASSET_EXTENSIONS: Record<PublicAssetKind, readonly string[]> = {
  logo: [".svg", ".png", ".webp"],
  chime: [".mp3"],
};

export function isValidPublicAssetUrl(value: unknown, kind: PublicAssetKind): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:"
      && Boolean(url.hostname)
      && !url.username
      && !url.password
      && !url.hash
      && PUBLIC_ASSET_EXTENSIONS[kind].some((extension) => url.pathname.toLowerCase().endsWith(extension));
  } catch {
    return false;
  }
}

export function getPublicAssetUrl(value: string | null | undefined, kind: PublicAssetKind): string | null {
  const candidate = value?.trim() ?? "";
  if (!candidate || !isValidPublicAssetUrl(candidate, kind)) return null;
  return new URL(candidate).toString();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export async function getApplicationTimeZone(db: D1Database): Promise<string> {
  const row = await db.prepare(`
    SELECT config_value
    FROM Config_File
    WHERE config_key = 'app.timezone'
  `).first<{ config_value: string | null }>();
  const configured = row?.config_value ?? DEFAULT_TIME_ZONE;
  return isValidTimeZone(configured) ? configured : DEFAULT_TIME_ZONE;
}

export function getBusinessDate(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function requireSameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function publishQueueChange(
  env: Pick<AuthBindings, "LIVE_HUB">,
  action: string,
): Promise<void> {
  try {
    const id = env.LIVE_HUB.idFromName("qms-personal-global");
    const hub = env.LIVE_HUB.get(id);
    const response = await hub.fetch("https://qms-live-hub/broadcast", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "queue.changed",
        action,
        occurred_at: nowIso(),
      }),
    });
    if (!response.ok) console.error("Queue notification failed", response.status);
  } catch (error) {
    console.error("Queue notification failed", error instanceof Error ? error.message : "Unknown error");
  }
}
