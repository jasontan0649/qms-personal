import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Button } from "../components/Button";
import {
  createCounter,
  createService,
  createServiceGroup,
  createStaff,
  deactivateCounter,
  deactivateService,
  deactivateServiceGroup,
  deactivateStaff,
  getManagement,
  updateCounter,
  updateService,
  updateServiceGroup,
  updateStaff,
  type CounterRecord,
  type ManagementSnapshot,
  type ServiceGroupRecord,
  type ServiceRecord,
  type StaffRecord,
} from "../services/superAdmin";

type ManagementTab = "service-groups" | "services" | "counters" | "staff";

type GroupForm = {
  id: number | null;
  prefix: string;
  display_name: string;
  slug: string;
  color_hex: string;
  wait_sla_minutes: number;
  is_active: boolean;
};
type ServiceForm = {
  id: number | null;
  display_name: string;
  service_group_id: number;
  is_active: boolean;
};
type CounterForm = {
  id: number | null;
  counter_name: string;
  display_name: string;
  service_group_ids: number[];
  is_active: boolean;
};
type StaffForm = {
  id: number | null;
  username: string;
  display_name: string;
  password: string;
  counter_ids: number[];
  survey_url: string;
  is_active: boolean;
};

const blankGroup = (): GroupForm => ({ id: null, prefix: "", display_name: "", slug: "", color_hex: "#1546A0", wait_sla_minutes: 10, is_active: true });
const blankService = (groupId = 0): ServiceForm => ({ id: null, display_name: "", service_group_id: groupId, is_active: true });
const blankCounter = (): CounterForm => ({ id: null, counter_name: "", display_name: "", service_group_ids: [], is_active: true });
const blankStaff = (): StaffForm => ({ id: null, username: "", display_name: "", password: "", counter_ids: [], survey_url: "", is_active: true });

const TAB_ITEMS: Array<{ id: ManagementTab; label: string }> = [
  { id: "service-groups", label: "Service Groups" },
  { id: "services", label: "Services" },
  { id: "counters", label: "Counters" },
  { id: "staff", label: "Staff" },
];

function toSlug(value: string) {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="su-field">
      <span className="su-field-label">{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </div>
  );
}

function StatusText({ active }: { active: boolean }) {
  return <span className={`su-status${active ? " su-status--active" : " su-status--inactive"}`}>{active ? "Active" : "Inactive"}</span>;
}

export function SuperAdminManagementPage() {
  const [snapshot, setSnapshot] = useState<ManagementSnapshot | null>(null);
  const [tab, setTab] = useState<ManagementTab>("service-groups");
  const [group, setGroup] = useState<GroupForm>(blankGroup);
  const [service, setService] = useState<ServiceForm>(blankService());
  const [counter, setCounter] = useState<CounterForm>(blankCounter);
  const [staff, setStaff] = useState<StaffForm>(blankStaff);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const refresh = useCallback(async () => {
    const result = await getManagement();
    setSnapshot(result);
    return result;
  }, []);

  useEffect(() => {
    let active = true;
    void getManagement()
      .then((result) => { if (active) setSnapshot(result); })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : "Unable to load management data."); })
      .finally(() => { if (active) setIsLoading(false); });
    return () => { active = false; };
  }, []);

  const activeGroups = useMemo(() => snapshot?.service_groups.filter((item) => item.is_active) ?? [], [snapshot]);
  const activeCounters = useMemo(() => snapshot?.counters.filter((item) => item.is_active) ?? [], [snapshot]);

  function changeTab(nextTab: ManagementTab) {
    setTab(nextTab);
    setError("");
    setSuccess("");
    if (nextTab === "service-groups") setGroup(blankGroup());
    if (nextTab === "services") setService(blankService(activeGroups[0]?.id ?? 0));
    if (nextTab === "counters") setCounter(blankCounter());
    if (nextTab === "staff") setStaff(blankStaff());
  }

  async function runSave(action: () => Promise<unknown>, message: string): Promise<boolean> {
    setError("");
    setSuccess("");
    setIsSaving(true);
    try {
      await action();
      await refresh();
      setSuccess(message);
      return true;
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Unable to save this record.");
      return false;
    } finally {
      setIsSaving(false);
    }
  }

  function selectGroup(item: ServiceGroupRecord) {
    setGroup({
      id: item.id,
      prefix: item.prefix,
      display_name: item.display_name,
      slug: item.slug,
      color_hex: item.color_hex,
      wait_sla_minutes: item.wait_sla_minutes,
      is_active: item.is_active,
    });
    setError("");
    setSuccess("");
  }

  function selectService(item: ServiceRecord) {
    setService({ id: item.id, display_name: item.display_name, service_group_id: item.service_group_id, is_active: item.is_active });
    setError("");
    setSuccess("");
  }

  function selectCounter(item: CounterRecord) {
    setCounter({ id: item.id, counter_name: item.counter_name, display_name: item.display_name, service_group_ids: item.service_group_ids, is_active: item.is_active });
    setError("");
    setSuccess("");
  }

  function selectStaff(item: StaffRecord) {
    setStaff({ id: item.id, username: item.username, display_name: item.display_name, password: "", counter_ids: item.counter_ids, survey_url: item.survey_url ?? "", is_active: item.is_active });
    setError("");
    setSuccess("");
  }

  async function submitGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = {
      prefix: group.prefix.trim().toUpperCase(),
      display_name: group.display_name.trim(),
      slug: group.slug.trim(),
      color_hex: group.color_hex.trim().toUpperCase(),
      wait_sla_minutes: Number(group.wait_sla_minutes),
    };
    const saved = await runSave(async () => {
      if (group.id) await updateServiceGroup(group.id, { ...body, is_active: group.is_active });
      else await createServiceGroup(body);
    }, group.id ? "Service Group updated." : "Service Group created.");
    if (saved && !group.id) setGroup(blankGroup());
  }

  async function submitService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = { display_name: service.display_name.trim(), service_group_id: Number(service.service_group_id) };
    const saved = await runSave(async () => {
      if (service.id) await updateService(service.id, { ...body, is_active: service.is_active });
      else await createService(body);
    }, service.id ? "Service updated." : "Service created.");
    if (saved && !service.id) setService(blankService(activeGroups[0]?.id ?? 0));
  }

  async function submitCounter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = {
      counter_name: counter.counter_name.trim(),
      display_name: counter.display_name.trim(),
      service_group_ids: counter.service_group_ids,
    };
    const saved = await runSave(async () => {
      if (counter.id) await updateCounter(counter.id, { ...body, is_active: counter.is_active });
      else await createCounter(body);
    }, counter.id ? "Counter updated." : "Counter created.");
    if (saved && !counter.id) setCounter(blankCounter());
  }

  async function submitStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = {
      username: staff.username.trim().toLowerCase(),
      display_name: staff.display_name.trim(),
      counter_ids: staff.counter_ids,
      survey_url: staff.survey_url.trim() || null,
    };
    const saved = await runSave(async () => {
      if (staff.id) {
        const updateBody = staff.password ? { ...body, password: staff.password, is_active: staff.is_active } : { ...body, is_active: staff.is_active };
        await updateStaff(staff.id, updateBody);
      } else {
        await createStaff({ ...body, password: staff.password });
      }
    }, staff.id ? "Staff account updated." : "Staff account created.");
    if (saved && !staff.id) setStaff(blankStaff());
    else if (saved) setStaff((current) => ({ ...current, password: "" }));
  }

  async function runDeactivate(kind: ManagementTab, id: number) {
    const labels: Record<ManagementTab, string> = {
      "service-groups": "Service Group",
      services: "Service",
      counters: "Counter",
      staff: "Staff account",
    };
    if (!window.confirm(`Deactivate this ${labels[kind]}? Historical records will be retained.`)) return;
    const saved = await runSave(async () => {
      if (kind === "service-groups") await deactivateServiceGroup(id);
      if (kind === "services") await deactivateService(id);
      if (kind === "counters") await deactivateCounter(id);
      if (kind === "staff") await deactivateStaff(id);
    }, `${labels[kind]} deactivated.`);
    if (!saved) return;
    if (kind === "service-groups") setGroup((current) => ({ ...current, is_active: false }));
    if (kind === "services") setService((current) => ({ ...current, is_active: false }));
    if (kind === "counters") setCounter((current) => ({ ...current, is_active: false }));
    if (kind === "staff") setStaff((current) => ({ ...current, is_active: false }));
  }

  async function runReactivate(kind: ManagementTab, id: number) {
    const saved = await runSave(async () => {
      if (kind === "service-groups") await updateServiceGroup(id, { is_active: true });
      if (kind === "services") await updateService(id, { is_active: true });
      if (kind === "counters") await updateCounter(id, { is_active: true });
      if (kind === "staff") await updateStaff(id, { is_active: true });
    }, "Record reactivated.");
    if (!saved) return;
    if (kind === "service-groups") setGroup((current) => ({ ...current, is_active: true }));
    if (kind === "services") setService((current) => ({ ...current, is_active: true }));
    if (kind === "counters") setCounter((current) => ({ ...current, is_active: true }));
    if (kind === "staff") setStaff((current) => ({ ...current, is_active: true }));
  }

  function toggleNumberList(values: number[], id: number) {
    return values.includes(id) ? values.filter((item) => item !== id) : [...values, id];
  }

  const activeTitle = TAB_ITEMS.find((item) => item.id === tab)?.label ?? "Management";

  if (isLoading) return <section className="su-page"><p>Loading management records…</p></section>;
  if (!snapshot) return <section className="su-page"><div className="su-alert su-alert--error">{error || "Management data is unavailable."}</div><Button variant="secondary" onClick={() => { setIsLoading(true); void refresh().catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Unable to load records.")).finally(() => setIsLoading(false)); }}>Retry</Button></section>;

  return (
    <section className="su-page su-management-page">
      <div className="su-page-heading su-page-heading--row">
        <div>
          <p className="eyebrow">Administration</p>
          <h1>Management</h1>
          <p>Configure Service Groups, Services, Counters and Staff accounts.</p>
        </div>
        <Button variant="secondary" onClick={() => { setIsLoading(true); setError(""); void refresh().catch((loadError: unknown) => setError(loadError instanceof Error ? loadError.message : "Unable to reload management data.")).finally(() => setIsLoading(false)); }}>Refresh data</Button>
      </div>

      <nav className="su-resource-tabs" aria-label="Management resources">
        {TAB_ITEMS.map((item) => (
          <button key={item.id} type="button" className={tab === item.id ? "is-active" : ""} onClick={() => changeTab(item.id)} aria-current={tab === item.id ? "page" : undefined}>
            {item.label}
            <span>{item.id === "service-groups" ? snapshot.service_groups.length : item.id === "services" ? snapshot.services.length : item.id === "counters" ? snapshot.counters.length : snapshot.staff.length}</span>
          </button>
        ))}
      </nav>

      {error ? <div className="su-alert su-alert--error" role="alert">{error}</div> : null}
      {success ? <div className="su-alert su-alert--success" role="status">{success}</div> : null}

      <div className="su-resource-layout">
        <section className="su-record-list" aria-label={`${activeTitle} list`}>
          <div className="su-panel-heading">
            <div><h2>{activeTitle}</h2><span>{tab === "staff" ? "Accounts and counter access" : "Select a record to edit"}</span></div>
            <Button variant="secondary" onClick={() => changeTab(tab)}>New</Button>
          </div>
          <div className="su-record-items">
            {tab === "service-groups" ? snapshot.service_groups.map((item) => (
              <button key={item.id} type="button" className={`su-record-item${group.id === item.id ? " is-selected" : ""}`} onClick={() => selectGroup(item)}>
                <span className="su-color-dot" style={{ backgroundColor: item.color_hex }} />
                <span className="su-record-copy"><strong>{item.display_name}</strong><small>{item.prefix} · /{item.slug}</small></span>
                <StatusText active={item.is_active} />
              </button>
            )) : null}
            {tab === "services" ? snapshot.services.map((item) => (
              <button key={item.id} type="button" className={`su-record-item${service.id === item.id ? " is-selected" : ""}`} onClick={() => selectService(item)}>
                <span className="su-record-copy"><strong>{item.display_name}</strong><small>{item.service_group_display_name}</small></span>
                <StatusText active={item.is_active} />
              </button>
            )) : null}
            {tab === "counters" ? snapshot.counters.map((item) => (
              <button key={item.id} type="button" className={`su-record-item${counter.id === item.id ? " is-selected" : ""}`} onClick={() => selectCounter(item)}>
                <span className="su-record-copy"><strong>{item.display_name}</strong><small>{item.service_group_ids.length} Service Group{item.service_group_ids.length === 1 ? "" : "s"}</small></span>
                <StatusText active={item.is_active} />
              </button>
            )) : null}
            {tab === "staff" ? snapshot.staff.map((item) => (
              <button key={item.id} type="button" className={`su-record-item${staff.id === item.id ? " is-selected" : ""}`} onClick={() => selectStaff(item)}>
                <span className="su-record-copy"><strong>{item.display_name}</strong><small>{item.username} · {item.counter_ids.length} Counter{item.counter_ids.length === 1 ? "" : "s"}</small></span>
                <StatusText active={item.is_active} />
              </button>
            )) : null}
            {((tab === "service-groups" && snapshot.service_groups.length === 0) || (tab === "services" && snapshot.services.length === 0) || (tab === "counters" && snapshot.counters.length === 0) || (tab === "staff" && snapshot.staff.length === 0)) ? <p className="su-empty-list">No records yet.</p> : null}
          </div>
        </section>

        <section className="su-editor-panel">
          <div className="su-panel-heading">
            <div><h2>{tab === "service-groups" ? group.id ? "Edit Service Group" : "New Service Group" : tab === "services" ? service.id ? "Edit Service" : "New Service" : tab === "counters" ? counter.id ? "Edit Counter" : "New Counter" : staff.id ? "Edit Staff Account" : "New Staff Account"}</h2><span>Fields marked required must be completed.</span></div>
            {tab === "service-groups" && group.id ? <span className="su-record-id">ID {group.id}</span> : null}
            {tab === "services" && service.id ? <span className="su-record-id">ID {service.id}</span> : null}
            {tab === "counters" && counter.id ? <span className="su-record-id">ID {counter.id}</span> : null}
            {tab === "staff" && staff.id ? <span className="su-record-id">ID {staff.id}</span> : null}
          </div>

          {tab === "service-groups" ? (
            <form className="su-editor-form" onSubmit={submitGroup}>
              <div className="su-form-grid">
                <Field label="Display name"><input required maxLength={100} value={group.display_name} onChange={(event) => setGroup((current) => ({ ...current, display_name: event.target.value, slug: current.id ? current.slug : toSlug(event.target.value) }))} /></Field>
                <Field label="Queue prefix" hint="1–4 uppercase letters"><input required maxLength={4} pattern="[A-Za-z]{1,4}" value={group.prefix} onChange={(event) => setGroup((current) => ({ ...current, prefix: event.target.value.toUpperCase() }))} /></Field>
                <Field label="URL slug" hint="Lowercase letters, numbers and hyphens"><input required maxLength={80} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" value={group.slug} onChange={(event) => setGroup((current) => ({ ...current, slug: event.target.value.toLowerCase() }))} /></Field>
                <Field label="Waiting SLA (minutes)"><input type="number" min={1} max={1440} required value={group.wait_sla_minutes} onChange={(event) => setGroup((current) => ({ ...current, wait_sla_minutes: Number(event.target.value) }))} /></Field>
                <Field label="Service Group colour"><div className="su-color-field"><input type="color" value={/^#[0-9A-Fa-f]{6}$/.test(group.color_hex) ? group.color_hex : "#1546A0"} onChange={(event) => setGroup((current) => ({ ...current, color_hex: event.target.value.toUpperCase() }))} /><input required pattern="#[0-9A-Fa-f]{6}" maxLength={7} value={group.color_hex} onChange={(event) => setGroup((current) => ({ ...current, color_hex: event.target.value.toUpperCase() }))} /></div></Field>
              </div>
              {group.id ? <div className="su-form-status"><StatusText active={group.is_active} /><span>Queue prefix cannot be changed after this group has issued a queue today.</span></div> : null}
              <div className="su-form-actions">
                <Button type="submit" disabled={isSaving || (Boolean(group.id) && !group.is_active)}>{isSaving ? "Saving…" : group.id ? "Save changes" : "Create Service Group"}</Button>
                {group.id && group.is_active ? <Button type="button" variant="secondary" disabled={isSaving} onClick={() => void runDeactivate("service-groups", group.id!)}>Deactivate</Button> : null}
                {group.id && !group.is_active ? <Button type="button" variant="secondary" disabled={isSaving} onClick={() => void runReactivate("service-groups", group.id!)}>Reactivate</Button> : null}
              </div>
            </form>
          ) : null}

          {tab === "services" ? (
            <form className="su-editor-form" onSubmit={submitService}>
              <div className="su-form-grid su-form-grid--single">
                <Field label="Service name"><input required maxLength={100} value={service.display_name} onChange={(event) => setService((current) => ({ ...current, display_name: event.target.value }))} /></Field>
                <Field label="Service Group"><select required value={service.service_group_id || ""} onChange={(event) => setService((current) => ({ ...current, service_group_id: Number(event.target.value) }))}><option value="" disabled>Select a Service Group</option>{(snapshot.service_groups).map((item) => <option key={item.id} value={item.id} disabled={!item.is_active}>{item.display_name}{item.is_active ? "" : " (inactive)"}</option>)}</select></Field>
              </div>
              {service.id ? <div className="su-form-status"><StatusText active={service.is_active} /><span>A Service cannot be moved after it has been used by a queue. Create a replacement instead.</span></div> : null}
              <div className="su-form-actions">
                <Button type="submit" disabled={isSaving || (Boolean(service.id) && !service.is_active) || !activeGroups.length}>{isSaving ? "Saving…" : service.id ? "Save changes" : "Create Service"}</Button>
                {service.id && service.is_active ? <Button type="button" variant="secondary" disabled={isSaving} onClick={() => void runDeactivate("services", service.id!)}>Deactivate</Button> : null}
                {service.id && !service.is_active ? <Button type="button" variant="secondary" disabled={isSaving} onClick={() => void runReactivate("services", service.id!)}>Reactivate</Button> : null}
              </div>
              {!activeGroups.length ? <p className="su-inline-note">Create an active Service Group before adding Services.</p> : null}
            </form>
          ) : null}

          {tab === "counters" ? (
            <form className="su-editor-form" onSubmit={submitCounter}>
              <div className="su-form-grid">
                <Field label="Internal counter name"><input required maxLength={80} value={counter.counter_name} onChange={(event) => setCounter((current) => ({ ...current, counter_name: event.target.value }))} /></Field>
                <Field label="Display name"><input required maxLength={80} value={counter.display_name} onChange={(event) => setCounter((current) => ({ ...current, display_name: event.target.value }))} /></Field>
              </div>
              <Field label="Service Group assignments" hint="A Counter can serve multiple Service Groups.">
                <div className="su-check-grid">{activeGroups.map((item) => <label className="su-check-option" key={item.id}><input type="checkbox" checked={counter.service_group_ids.includes(item.id)} onChange={() => setCounter((current) => ({ ...current, service_group_ids: toggleNumberList(current.service_group_ids, item.id) }))} /><span className="su-color-dot" style={{ backgroundColor: item.color_hex }} />{item.display_name}</label>)}</div>
              </Field>
              {counter.id ? <div className="su-form-status"><StatusText active={counter.is_active} /><span>Assignments cannot be removed while the Counter has active queues in that Service Group.</span></div> : null}
              <div className="su-form-actions">
                <Button type="submit" disabled={isSaving || !activeGroups.length || (Boolean(counter.id) && !counter.is_active) || counter.service_group_ids.length === 0}>{isSaving ? "Saving…" : counter.id ? "Save changes" : "Create Counter"}</Button>
                {counter.id && counter.is_active ? <Button type="button" variant="secondary" disabled={isSaving} onClick={() => void runDeactivate("counters", counter.id!)}>Deactivate</Button> : null}
                {counter.id && !counter.is_active ? <Button type="button" variant="secondary" disabled={isSaving} onClick={() => void runReactivate("counters", counter.id!)}>Reactivate</Button> : null}
              </div>
            </form>
          ) : null}

          {tab === "staff" ? (
            <form className="su-editor-form" onSubmit={submitStaff}>
              <div className="su-form-grid">
                <Field label="Username" hint="3–50 lowercase letters, numbers, dots, underscores or hyphens"><input required minLength={3} maxLength={50} pattern="[a-z0-9._-]{3,50}" autoCapitalize="none" value={staff.username} onChange={(event) => setStaff((current) => ({ ...current, username: event.target.value.toLowerCase() }))} /></Field>
                <Field label="Display name"><input required maxLength={100} value={staff.display_name} onChange={(event) => setStaff((current) => ({ ...current, display_name: event.target.value }))} /></Field>
                <Field label={staff.id ? "New password (optional)" : "Initial password"} hint="12–128 characters. Leave blank when no password change is needed."><input type="password" autoComplete="new-password" required={!staff.id} minLength={12} maxLength={128} value={staff.password} onChange={(event) => setStaff((current) => ({ ...current, password: event.target.value }))} /></Field>
                <Field label="Survey URL (optional)" hint="HTTPS URL only"><input type="url" placeholder="https://example.com/survey" value={staff.survey_url} onChange={(event) => setStaff((current) => ({ ...current, survey_url: event.target.value }))} /></Field>
              </div>
              <Field label="Counter assignments" hint="Staff can be assigned to multiple Counters. An existing account can be left unassigned.">
                <div className="su-check-grid">{activeCounters.map((item) => <label className="su-check-option" key={item.id}><input type="checkbox" checked={staff.counter_ids.includes(item.id)} onChange={() => setStaff((current) => ({ ...current, counter_ids: toggleNumberList(current.counter_ids, item.id) }))} />{item.display_name}</label>)}</div>
              </Field>
              {staff.id ? <div className="su-form-status"><StatusText active={staff.is_active} /><span>Password changes and deactivation revoke existing Staff sessions.</span></div> : null}
              <div className="su-form-actions">
                <Button type="submit" disabled={isSaving || (!staff.id && staff.counter_ids.length === 0) || (Boolean(staff.id) && !staff.is_active)}>{isSaving ? "Saving…" : staff.id ? "Save changes" : "Create Staff account"}</Button>
                {staff.id && staff.is_active ? <Button type="button" variant="secondary" disabled={isSaving} onClick={() => void runDeactivate("staff", staff.id!)}>Deactivate</Button> : null}
                {staff.id && !staff.is_active ? <Button type="button" variant="secondary" disabled={isSaving} onClick={() => void runReactivate("staff", staff.id!)}>Reactivate</Button> : null}
              </div>
              {staff.id && staff.password ? <p className="su-inline-note">Saving a new password will sign out all current sessions for this account.</p> : null}
            </form>
          ) : null}
        </section>
      </div>
    </section>
  );
}
