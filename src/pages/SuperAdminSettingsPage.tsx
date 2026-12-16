import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Button } from "../components/Button";
import { useBranding } from "../app/branding";
import { getSuperAdminSettings, updateSuperAdminSettings, type SuperAdminSettings } from "../services/superAdmin";

const DEFAULT_SETTINGS: SuperAdminSettings = {
  "app.timezone": "Asia/Kuala_Lumpur",
  "queue.registration_enabled": true,
  "queue.number_padding": 3,
  "queue.operating_hours_enabled": false,
  "queue.open_time": "08:00",
  "queue.close_time": "17:00",
  "queue.operating_days": ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
  "queue.closed_dates": [],
  "branding.organisation_name": "Queue Management System",
  "branding.logo_key": "",
  "branding.heading": "Welcome",
  "branding.description": "Select a service to get a queue number.",
  "branding.footer_text": "",
  "notifications.chime_key": "",
};

const WEEKDAYS = [
  { value: "mon", label: "Mon" },
  { value: "tue", label: "Tue" },
  { value: "wed", label: "Wed" },
  { value: "thu", label: "Thu" },
  { value: "fri", label: "Fri" },
  { value: "sat", label: "Sat" },
  { value: "sun", label: "Sun" },
];

function isValidTimeZone(value: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function isValidAssetUrl(value: string, kind: "logo" | "chime") {
  if (!value.trim()) return true;
  try {
    const url = new URL(value.trim());
    const extensions = kind === "logo" ? [".svg", ".png", ".webp"] : [".mp3"];
    return url.protocol === "https:" && Boolean(url.hostname) && !url.username && !url.password && !url.hash
      && extensions.some((extension) => url.pathname.toLowerCase().endsWith(extension));
  } catch {
    return false;
  }
}

export function SuperAdminSettingsPage() {
  const branding = useBranding();
  const [settings, setSettings] = useState<SuperAdminSettings>(DEFAULT_SETTINGS);
  const [isLoading, setIsLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [closedDateInput, setClosedDateInput] = useState("");
  const [isTestingChime, setIsTestingChime] = useState(false);

  const load = useCallback(async () => {
    const response = await getSuperAdminSettings();
    setSettings(response.settings);
    setHasLoaded(true);
  }, []);

  useEffect(() => {
    let active = true;
    void getSuperAdminSettings()
      .then((response) => { if (active) { setSettings(response.settings); setHasLoaded(true); } })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : "Unable to load application settings."); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, []);

  function update<K extends keyof SuperAdminSettings>(key: K, value: SuperAdminSettings[K]) {
    setSettings((current) => ({ ...current, [key]: value }));
    setSuccess("");
  }

  function toggleDay(day: string) {
    const current = settings["queue.operating_days"];
    update("queue.operating_days", current.includes(day) ? current.filter((item) => item !== day) : [...current, day]);
  }

  function addClosedDate() {
    if (!closedDateInput || settings["queue.closed_dates"].includes(closedDateInput)) return;
    update("queue.closed_dates", [...settings["queue.closed_dates"], closedDateInput].sort());
    setClosedDateInput("");
  }

  async function testChime() {
    const url = settings["notifications.chime_key"].trim();
    if (!url || !isValidAssetUrl(url, "chime")) {
      setError("Enter a valid public HTTPS URL ending in .mp3 before testing the chime.");
      return;
    }
    setError("");
    setIsTestingChime(true);
    const audio = new Audio(url);
    audio.setAttribute("referrerpolicy", "no-referrer");
    audio.preload = "auto";
    audio.addEventListener("ended", () => setIsTestingChime(false), { once: true });
    audio.addEventListener("error", () => {
      setIsTestingChime(false);
      setError("The chime could not be loaded. Check that the MP3 URL is publicly accessible.");
    }, { once: true });
    try {
      await audio.play();
    } catch {
      setIsTestingChime(false);
      setError("The browser could not play this MP3. Check the URL and browser audio permissions.");
    }
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");
    if (!isValidTimeZone(settings["app.timezone"].trim())) {
      setError("Enter a valid IANA timezone, for example Asia/Kuala_Lumpur.");
      return;
    }
    if (settings["queue.operating_hours_enabled"] && settings["queue.close_time"] <= settings["queue.open_time"]) {
      setError("Closing time must be later than opening time. Overnight schedules are not supported.");
      return;
    }
    if (!isValidAssetUrl(settings["branding.logo_key"], "logo")) {
      setError("Logo URL must use HTTPS and end in .svg, .png or .webp.");
      return;
    }
    if (!isValidAssetUrl(settings["notifications.chime_key"], "chime")) {
      setError("Notification chime URL must use HTTPS and end in .mp3.");
      return;
    }
    setIsSaving(true);
    try {
      const cleaned = { ...settings, "app.timezone": settings["app.timezone"].trim() };
      await updateSuperAdminSettings(cleaned);
      setSettings(cleaned);
      await branding.refresh();
      setSuccess("Settings saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to save settings.");
    } finally {
      setIsSaving(false);
    }
  }

  if (isLoading) return <section className="su-page"><p>Loading application settings…</p></section>;
  if (!hasLoaded) return (
    <section className="su-page">
      <div className="su-page-heading"><p className="eyebrow">Administration</p><h1>Settings</h1></div>
      <div className="su-alert su-alert--error" role="alert">{error || "Application settings could not be loaded."}</div>
      <Button variant="secondary" onClick={() => { setIsLoading(true); setError(""); void load().catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Unable to load application settings.")).finally(() => setIsLoading(false)); }}>Retry</Button>
    </section>
  );

  return (
    <section className="su-page su-settings-page">
      <div className="su-page-heading su-page-heading--row">
        <div>
          <p className="eyebrow">Administration</p>
          <h1>Settings</h1>
          <p>Configure the business timezone, queue availability and public-facing text.</p>
        </div>
        <Button variant="secondary" onClick={() => { setIsLoading(true); void load().catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Unable to reload settings.")).finally(() => setIsLoading(false)); }}>Reload settings</Button>
      </div>

      {error ? <div className="su-alert su-alert--error" role="alert">{error}</div> : null}
      {success ? <div className="su-alert su-alert--success" role="status">{success}</div> : null}

      <form className="su-settings-form" onSubmit={saveSettings}>
        <div className="su-settings-grid">
          <section className="su-settings-panel">
            <div className="su-panel-heading"><div><h2>Business settings</h2><span>Timezone and queue numbering</span></div></div>
            <div className="su-settings-panel-body">
              <div className="su-field">
                <label htmlFor="su-timezone">Application timezone</label>
                <input id="su-timezone" required maxLength={100} value={settings["app.timezone"]} onChange={(event) => update("app.timezone", event.target.value)} placeholder="Asia/Kuala_Lumpur" />
                <small>Use an IANA timezone identifier. Existing queue dates are not changed when this setting changes.</small>
              </div>
              <div className="su-field">
                <label htmlFor="su-padding">Queue number padding</label>
                <input id="su-padding" type="number" min={1} max={6} required value={settings["queue.number_padding"]} onChange={(event) => update("queue.number_padding", Number(event.target.value))} />
                <small>Example: 3 produces A001, A002, and so on.</small>
              </div>
              <label className="su-toggle-row"><input type="checkbox" checked={settings["queue.registration_enabled"]} onChange={(event) => update("queue.registration_enabled", event.target.checked)} /><span><strong>Queue registration enabled</strong><small>Allow students to register for a queue.</small></span></label>
            </div>
          </section>

          <section className="su-settings-panel">
            <div className="su-panel-heading"><div><h2>Operating schedule</h2><span>Optional registration availability rules</span></div></div>
            <div className="su-settings-panel-body">
              <label className="su-toggle-row"><input type="checkbox" checked={settings["queue.operating_hours_enabled"]} onChange={(event) => update("queue.operating_hours_enabled", event.target.checked)} /><span><strong>Enforce operating schedule</strong><small>Registration is blocked outside the configured schedule.</small></span></label>
              <div className="su-form-grid">
                <div className="su-field"><label htmlFor="su-open-time">Opening time</label><input id="su-open-time" type="time" required disabled={!settings["queue.operating_hours_enabled"]} value={settings["queue.open_time"]} onChange={(event) => update("queue.open_time", event.target.value)} /></div>
                <div className="su-field"><label htmlFor="su-close-time">Closing time</label><input id="su-close-time" type="time" required disabled={!settings["queue.operating_hours_enabled"]} value={settings["queue.close_time"]} onChange={(event) => update("queue.close_time", event.target.value)} /></div>
              </div>
              <div className="su-field"><label>Operating days</label><div className="su-weekday-options">{WEEKDAYS.map((day) => <label key={day.value} className={settings["queue.operating_days"].includes(day.value) ? "is-selected" : ""}><input type="checkbox" disabled={!settings["queue.operating_hours_enabled"]} checked={settings["queue.operating_days"].includes(day.value)} onChange={() => toggleDay(day.value)} />{day.label}</label>)}</div></div>
              <div className="su-field"><label htmlFor="su-closed-date">Closed dates</label><div className="su-date-add"><input id="su-closed-date" type="date" disabled={!settings["queue.operating_hours_enabled"]} value={closedDateInput} onChange={(event) => setClosedDateInput(event.target.value)} /><Button type="button" variant="secondary" disabled={!settings["queue.operating_hours_enabled"] || !closedDateInput || settings["queue.closed_dates"].length >= 366 || settings["queue.closed_dates"].includes(closedDateInput)} onClick={addClosedDate}>Add date</Button></div><div className="su-date-list">{settings["queue.closed_dates"].length ? settings["queue.closed_dates"].map((date) => <span key={date}>{date}<button type="button" disabled={!settings["queue.operating_hours_enabled"]} aria-label={`Remove ${date}`} onClick={() => update("queue.closed_dates", settings["queue.closed_dates"].filter((item) => item !== date))}>×</button></span>) : <small>No closed dates configured.</small>}</div><small>Dates use the configured application timezone. Maximum 366 entries.</small></div>
            </div>
          </section>

          <section className="su-settings-panel su-settings-panel--wide">
            <div className="su-panel-heading"><div><h2>Public branding</h2><span>Text shown on the student portal and public pages</span></div></div>
            <div className="su-settings-panel-body">
              <div className="su-form-grid">
                <div className="su-field"><label htmlFor="su-org-name">Organisation name</label><input id="su-org-name" required maxLength={120} value={settings["branding.organisation_name"]} onChange={(event) => update("branding.organisation_name", event.target.value)} /></div>
                <div className="su-field"><label htmlFor="su-brand-heading">Landing page heading</label><input id="su-brand-heading" maxLength={120} value={settings["branding.heading"]} onChange={(event) => update("branding.heading", event.target.value)} /></div>
                <div className="su-field su-field--full"><label htmlFor="su-brand-description">Landing page description</label><textarea id="su-brand-description" rows={3} maxLength={500} value={settings["branding.description"]} onChange={(event) => update("branding.description", event.target.value)} /></div>
                <div className="su-field su-field--full"><label htmlFor="su-footer-text">Footer text</label><textarea id="su-footer-text" rows={2} maxLength={500} value={settings["branding.footer_text"]} onChange={(event) => update("branding.footer_text", event.target.value)} /></div>
              </div>
              <div className="su-form-grid su-form-grid--asset">
                <div className="su-field">
                  <label htmlFor="su-logo-key">Logo URL</label>
                  <input id="su-logo-key" type="url" maxLength={2048} value={settings["branding.logo_key"]} onChange={(event) => update("branding.logo_key", event.target.value)} placeholder="https://example.edu.my/assets/logo.svg" />
                  <small>Public HTTPS URL. Supported formats: SVG, PNG and WebP.</small>
                  {settings["branding.logo_key"].trim() && isValidAssetUrl(settings["branding.logo_key"], "logo") ? (
                    <div className="su-asset-preview"><img key={settings["branding.logo_key"]} src={settings["branding.logo_key"].trim()} alt="Organisation logo preview" referrerPolicy="no-referrer" onError={(event: { currentTarget: HTMLImageElement }) => { event.currentTarget.style.display = "none"; }} /></div>
                  ) : null}
                </div>
                <div className="su-field">
                  <label htmlFor="su-chime-key">Notification chime URL</label>
                  <input id="su-chime-key" type="url" maxLength={2048} value={settings["notifications.chime_key"]} onChange={(event) => update("notifications.chime_key", event.target.value)} placeholder="https://example.edu.my/assets/queue-chime.mp3" />
                  <small>Public HTTPS URL to a publicly accessible MP3 file. The Staff Terminal requires sound to be enabled by the user.</small>
                  <div className="su-asset-actions"><Button type="button" variant="secondary" onClick={() => void testChime()} disabled={isTestingChime || !settings["notifications.chime_key"].trim() || !isValidAssetUrl(settings["notifications.chime_key"], "chime")}>{isTestingChime ? "Playing…" : "Test Chime"}</Button></div>
                </div>
              </div>
            </div>
          </section>
        </div>
        <div className="su-settings-actions"><span>Changes are saved to application configuration.</span><Button type="submit" disabled={isSaving}>{isSaving ? "Saving…" : "Save settings"}</Button></div>
      </form>
    </section>
  );
}
