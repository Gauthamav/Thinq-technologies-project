import { useEffect, useId, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "./api";
import type { Session } from "./api";

type Row = Record<string, unknown>;
type Listing = { items: Row[]; pagination?: { totalPages: number } };
const panel = "rounded-xl border border-slate-200 bg-white p-5";
const field = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2";
const button = "rounded-lg bg-action px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60";
const secondary = "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-60";
const text = (value: unknown) => typeof value === "boolean" ? value ? "Granted" : "Denied" : String(value ?? "—");
const title = (key: string) => key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, value => value.toUpperCase());
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Request failed.";
export const adminLinks = [
  ["roles", "Roles"], ["permissions", "Permission Matrix"], ["approval-levels", "Approval Levels"],
  ["branches", "Branches"], ["employees", "Employees"], ["reports", "Reports"],
  ["audit", "Audit Log"], ["notifications", "Notifications"],
] as const;

function useList(path: string, version = 0) {
  const [state, setState] = useState<{ key: string; data?: Listing; error?: string }>();
  const key = path + "#" + version;
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<Listing>(path, { signal: controller.signal }).then(data => setState({ key, data }))
      .catch(error => { if (!controller.signal.aborted) setState({ key, error: errorMessage(error) }); });
    return () => controller.abort();
  }, [key, path]);
  return state?.key === key ? state : undefined;
}

function Table({ rows, columns, action }: { rows: Row[]; columns: string[]; action?: (row: Row) => ReactNode }) {
  if (!rows.length) return <p className="text-slate-600">No records found.</p>;
  return <div className="overflow-x-auto"><table className="w-full min-w-[440px] text-left text-sm">
    <thead className="bg-slate-50"><tr>{columns.map(key => <th key={key} scope="col" className="px-3 py-3">{title(key)}</th>)}{action && <th scope="col" className="px-3 py-3">Actions</th>}</tr></thead>
    <tbody className="divide-y divide-slate-100">{rows.map((row, index) => <tr key={String(row.id ?? index)}>
      {columns.map(key => <td key={key} className="px-3 py-3">{text(row[key])}</td>)}
      {action && <td className="px-3 py-3">{action(row)}</td>}
    </tr>)}</tbody>
  </table></div>;
}

function ListingPanel({ result, columns, action, page, setPage }: { result: ReturnType<typeof useList>; columns: string[]; action?: (row: Row) => ReactNode; page: number; setPage: (page: number) => void }) {
  return <section className={panel}>
    {result?.error ? <p role="alert" className="text-red-700">{result.error}</p>
      : result?.data ? <Table rows={result.data.items} columns={columns} action={action} /> : <p role="status">Loading…</p>}
    {result?.data?.pagination && result.data.pagination.totalPages > 1 && <div className="mt-4 flex items-center gap-3">
      <button className={secondary} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span className="text-sm">Page {page} of {result.data.pagination.totalPages}</span>
      <button className={secondary} disabled={page >= result.data.pagination.totalPages} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </section>;
}

function Entry({ name, label, type = "text", maxLength }: { name: string; label: string; type?: string; maxLength?: number }) {
  return <label className="block text-sm font-semibold">{label}<input className={field} name={name} type={type} maxLength={maxLength} required /></label>;
}
function Choices({ name, label, rows, empty, selected = "" }: { name: string; label: string; rows: Row[]; empty: string; selected?: string }) {
  const id = useId();
  return <div>
    <label htmlFor={id} className="block text-sm font-semibold">{label}</label>
    <select id={id} className={field} name={name} defaultValue={selected}>
      <option value="">{empty}</option>{rows.map(row => <option key={String(row.id)} value={String(row.id)}>{text(row.name)}</option>)}
    </select>
  </div>;
}

async function submit(event: FormEvent<HTMLFormElement>, run: (fields: FormData) => Promise<void>, setBusy: (value: boolean) => void, setMessage: (value: string) => void) {
  event.preventDefault();
  const form = event.currentTarget;
  setMessage("");
  setBusy(true);
  try { await run(new FormData(form)); form.reset(); }
  catch (error) { setMessage(errorMessage(error)); }
  finally { setBusy(false); }
}
const body = (method: string, value: object) => ({ method, body: JSON.stringify(value) });

function Directory({ employees }: { employees: boolean }) {
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const path = employees ? "/users" : "/branches";
  const listed = useList(path + "?" + new URLSearchParams({ page: String(page), search }), version);

  return <>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-bold">{employees ? "Employee List" : "Branch Management"}</h1>
      {employees && <Link className={button} to="/employees/new">Add employee</Link>}
    </div>
    {!employees && <form className={panel + " grid gap-4 sm:grid-cols-2"} onSubmit={event => void submit(event, async fields => {
      await api(path, body("POST", Object.fromEntries(fields)));
      setPage(1);
      setVersion(value => value + 1);
    }, setBusy, setMessage)}>
      <h2 className="text-lg font-semibold sm:col-span-2">Add branch</h2>
      <Entry name="name" label="Branch name" maxLength={100} />
      <Entry name="code" label="Branch code" maxLength={20} />
      <div><button className={button} disabled={busy}>Create branch</button></div>
    </form>}
    {message && <p role="alert" className="text-red-700">{message}</p>}
    <label className="block max-w-sm text-sm font-semibold">Search
      <input type="search" className={field} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
    </label>
    <ListingPanel result={listed} columns={employees ? ["name", "email", "roleName", "branchName", "status"] : ["name", "code", "status"]}
      page={page} setPage={setPage}
      action={employees ? row => <Link className={secondary} to={"/employees/" + row.id} aria-label={"View " + row.name}>View</Link> : undefined} />
  </>;
}

export function EmployeePage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState<{ id: string; user?: Row; error?: string }>();
  const [message, setMessage] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const user = loaded?.id === id ? loaded?.user : undefined;
  const editing = !id || assigning;
  const roleResult = useList(editing ? "/roles?status=ACTIVE&limit=100" : "");
  const branchResult = useList(editing ? "/branches?limit=100" : "");
  const roles = roleResult?.data?.items ?? [];
  const branches = branchResult?.data?.items.filter(row => row.status === "ACTIVE") ?? [];
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    api<{ user: Row }>("/users/" + id, { signal: controller.signal }).then(({ user }) => {
      if (!controller.signal.aborted) setLoaded({ id, user });
    }).catch(error => { if (!controller.signal.aborted) setLoaded({ id, error: errorMessage(error) }); });
    return () => controller.abort();
  }, [id]);

  async function changeStatus() {
    if (!user || !id) return;
    const status = user.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    if (status === "INACTIVE" && !window.confirm("Deactivate " + user.name + "?")) return;
    setBusy(true);
    setMessage("");
    setNotice("");
    try {
      const { user: saved } = await api<{ user: Row }>("/users/" + id + "/status", body("PATCH", { status }));
      setLoaded({ id, user: saved });
      setNotice(status === "ACTIVE" ? "Employee activated." : "Employee deactivated.");
    } catch (error) { setMessage(errorMessage(error)); }
    finally { setBusy(false); }
  }

  return <div className="space-y-5">
    <Link to="/employees" className="text-sm font-semibold text-action">All employees</Link>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-3xl font-bold">{id ? "Employee Details" : "Add Employee"}</h1>
      {user && <div className="flex flex-wrap gap-2">
        <button className={button} disabled={busy} onClick={() => { setAssigning(true); setMessage(""); setNotice(""); }}>Change assignment</button>
        <button className={secondary} disabled={busy} onClick={() => void changeStatus()}>{user.status === "ACTIVE" ? "Deactivate" : "Activate"}</button>
      </div>}
    </div>
    {id && !user && (loaded?.id === id && loaded?.error ? <p role="alert">{loaded.error}</p> : <p role="status">Loading employee…</p>)}
    {user && <section className={panel}>
      <h2 className="text-lg font-semibold">{text(user.name)}</h2>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{["email", "roleName", "branchName", "status", "createdAt"].map(key =>
        <div key={key}><dt className="text-sm text-slate-600">{title(key)}</dt><dd>{text(user[key])}</dd></div>)}</dl>
    </section>}
    {editing && <form className={panel + " grid gap-4 sm:grid-cols-2"} onSubmit={event => void submit(event, async fields => {
      const values = Object.fromEntries(fields);
      const payload = { roleId: values.roleId, branchId: values.branchId || null };
      if (id) {
        const { user } = await api<{ user: Row }>("/users/" + id + "/assignment", body("PATCH", payload));
        setLoaded({ id, user });
        setAssigning(false);
        setNotice("Assignment saved.");
      } else {
        const { user } = await api<{ user: Row }>("/users", body("POST", { ...values, ...payload }));
        navigate("/employees/" + user.id, { replace: true });
      }
    }, setBusy, setMessage)}>
      {id && <h2 className="text-lg font-semibold sm:col-span-2">Change assignment</h2>}
      {!id && <>
        <Entry name="name" label="Employee name" maxLength={100} />
        <Entry name="email" label="Work email" type="email" maxLength={254} />
        <Entry name="password" label="Password" type="password" maxLength={72} />
      </>}
      <Choices name="roleId" label="Role" empty="Select an active role" rows={roles} key={"roles-" + roles.length} selected={String(user?.roleId ?? "")} />
      <Choices name="branchId" label="Branch" empty="No branch (System Administrator only)" rows={branches} key={"branches-" + branches.length} selected={String(user?.branchId ?? "")} />
      <div className="flex gap-2 sm:col-span-2">
        <button className={button} disabled={busy || !roleResult?.data || !branchResult?.data}>{id ? "Save assignment" : "Create employee"}</button>
        {id ? <button type="button" className={secondary} onClick={() => setAssigning(false)}>Cancel</button>
          : <Link className={secondary} to="/employees">Cancel</Link>}
      </div>
    </form>}
    {(message || roleResult?.error || branchResult?.error) && <p role="alert" className="text-red-700">{message || roleResult?.error || branchResult?.error}</p>}
    {notice && <p role="status" className="text-green-800">{notice}</p>}
  </div>;
}

const reportNames = {
  "role-summary": "Role Summary", "permission-matrix": "Permission Matrix",
  "role-assignments": "Role Assignment Report", "inactive-roles": "Inactive Roles",
};
function MatrixRoleSelector({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Row>();
  const params = new URLSearchParams({ search, page: String(page), limit: "25" });
  const result = useList("/roles?" + params);
  const rows = result?.data?.items ?? [];
  const selectedOutsidePage = selected && selected.id === value && !rows.some(row => row.id === value);
  return <div className="flex flex-wrap items-end gap-2">
    <label className="text-sm font-semibold">Find a role
      <input type="search" className={field} value={search} maxLength={100}
        onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Role name" />
    </label>
    <div>
      <label htmlFor="matrix-role" className="block text-sm font-semibold">Role</label>
      <select id="matrix-role" className={field} value={value} onChange={event => {
        const id = event.target.value;
        setSelected(rows.find(row => row.id === id) ?? (selected?.id === id ? selected : undefined));
        onChange(id);
      }}>
        <option value="">All roles</option>
        {selectedOutsidePage && <option value={value}>{text(selected.name)}</option>}
        {rows.map(row => <option key={String(row.id)} value={String(row.id)}>{text(row.name)}</option>)}
      </select>
    </div>
    <button type="button" className={secondary} disabled={page <= 1} onClick={() => setPage(current => current - 1)}>Previous roles</button>
    <button type="button" className={secondary} disabled={page >= (result?.data?.pagination?.totalPages ?? 0)}
      onClick={() => setPage(current => current + 1)}>Next roles</button>
    {result?.error && <span role="alert" className="text-sm text-red-700">{result.error}</span>}
    {result?.data && !rows.length && <span role="status" className="text-sm">No matching roles.</span>}
  </div>;
}

function ReportPage({ section }: { section: string }) {
  const [version, setVersion] = useState(0);
  const [statusFilter, setStatusFilter] = useState("");
  const [scopeFilter, setScopeFilter] = useState("");
  const [report, setReport] = useState<keyof typeof reportNames>("role-summary");
  const [page, setPage] = useState(1);
  const [roleId, setRoleId] = useState("");
  const [search, setSearch] = useState("");
  const selected = section === "permissions" ? "permission-matrix" : section === "approval-levels" ? "role-summary" : report;
  const base = section === "audit" ? "/audit-logs" : section === "notifications" ? "/notifications" : "/reports/" + selected;
  const params = new URLSearchParams();
  if (roleId) params.set("roleId", roleId);
  if (statusFilter && (selected === "role-summary" || selected === "role-assignments")) params.set("status", statusFilter);
  if (scopeFilter && (selected === "role-summary" || selected === "inactive-roles")) params.set("branchScope", scopeFilter);
  if (search && selected !== "permission-matrix") params.set(section === "audit" || section === "notifications" ? "eventType" : "search", search);
  const listed = useList(base + "?" + new URLSearchParams({ ...Object.fromEntries(params), page: String(page) }), version);
  const columns = section === "audit" ? ["eventType", "targetType", "actorId", "createdAt"]
    : section === "notifications" ? ["message", "eventType", "createdAt"]
      : section === "approval-levels" ? ["name", "approvalLevel", "approvalLimit"]
        : selected === "role-assignments" ? ["name", "email", "roleName", "branchName", "status"]
          : ["name", "status", "branchScope", "approvalLevel", "userCount"];
  const matrix = selected === "permission-matrix" && (section === "permissions" || section === "reports");
  return <>
    <h1 className="text-3xl font-bold">{adminLinks.find(([key]) => key === section)?.[1]}</h1>
    <div className="flex flex-wrap items-end gap-3">
      {section === "reports" && <div>
        <label htmlFor="report-type" className="block text-sm font-semibold">Report</label>
        <select id="report-type" className={field} value={report} onChange={event => { setReport(event.target.value as keyof typeof reportNames); setPage(1); setSearch(""); setRoleId(""); setStatusFilter(""); setScopeFilter(""); }}>
          {Object.entries(reportNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>}
      {matrix ? <MatrixRoleSelector value={roleId} onChange={value => { setRoleId(value); setPage(1); }} />
        : <label className="text-sm font-semibold">{section === "audit" || section === "notifications" ? "Event type" : "Search"}
        <input className={field} value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} />
      </label>}
      {section === "reports" && (selected === "role-summary" || selected === "role-assignments") && <label className="text-sm font-semibold">Status
        <select className={field} value={statusFilter} onChange={event => { setStatusFilter(event.target.value); setPage(1); }}>
          <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option>
        </select>
      </label>}
      {section === "reports" && (selected === "role-summary" || selected === "inactive-roles") && <label className="text-sm font-semibold">Branch scope
        <select className={field} value={scopeFilter} onChange={event => { setScopeFilter(event.target.value); setPage(1); }}>
          <option value="">All scopes</option><option value="ASSIGNED_BRANCH">Assigned branch</option>
          <option value="SELECTED_BRANCHES">Selected branches</option><option value="ALL_BRANCHES">All branches</option>
        </select>
      </label>}
      {(section === "reports" || section === "permissions") && <a className={secondary} href={"/api/v1" + base + "/export?" + params}>Export CSV</a>}
    </div>
    {matrix ? <Matrix result={listed} page={page} setPage={setPage} editable={section === "permissions" && Boolean(roleId)}
      onSave={() => setVersion(value => value + 1)} /> :
      <ListingPanel result={listed} columns={columns} page={page} setPage={setPage} action={section === "approval-levels"
        ? row => <a href={"/roles/" + row.id} className="font-semibold text-action">View role</a>
        : section === "audit" ? row => <details><summary className="cursor-pointer font-semibold">Details</summary><pre className="max-w-sm overflow-auto whitespace-pre-wrap">{JSON.stringify({ actor: row.actorSnapshot, before: row.before, after: row.after }, null, 2)}</pre></details>
          : undefined} />}
  </>;
}

type MatrixEntry = { module: string; action: string; granted: boolean };

function MatrixEditor({ role, entries, onSave }: { role: Row; entries: MatrixEntry[]; onSave: () => void }) {
  const [grants, setGrants] = useState(() => new Set(entries.filter(entry => entry.granted).map(entry => entry.module + "/" + entry.action)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <form className="space-y-4" onSubmit={async event => {
    event.preventDefault();
    setError("");
    if (!grants.size) { setError("Select at least one permission."); return; }
    const grouped = new Map<string, string[]>();
    for (const entry of entries) {
      if (grants.has(entry.module + "/" + entry.action)) {
        grouped.set(entry.module, [...(grouped.get(entry.module) ?? []), entry.action]);
      }
    }
    setBusy(true);
    try {
      await api("/roles/" + role.roleId + "/permissions", body("PUT", {
        expectedRevision: role.revision, permissions: Array.from(grouped, ([module, actions]) => ({ module, actions })),
      }));
      onSave();
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  }}>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{[...new Set(entries.map(entry => entry.module))].map(module =>
      <fieldset className="rounded-lg border border-slate-200 p-3" key={module}>
        <legend className="px-1 text-sm font-semibold">{module}</legend>
        <div className="grid grid-cols-2 gap-2">{entries.filter(entry => entry.module === module).map(entry => {
          const key = module + "/" + entry.action;
          return <label className="flex items-center gap-2 text-sm capitalize" key={key}>
            <input type="checkbox" aria-label={module + " " + entry.action} checked={grants.has(key)}
              onChange={event => {
                const checked = event.target.checked;
                setGrants(current => { const next = new Set(current); if (checked) next.add(key); else next.delete(key); return next; });
              }} />{entry.action.toLowerCase()}
          </label>;
        })}</div>
      </fieldset>)}</div>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <button className={button} disabled={busy}>{busy ? "Saving…" : "Save permissions"}</button>
  </form>;
}

function Matrix({ result, page, setPage, editable, onSave }: { result: ReturnType<typeof useList>; page: number; setPage: (page: number) => void; editable: boolean; onSave: () => void }) {
  const actions = ["VIEW", "CREATE", "EDIT", "DELETE", "APPROVE", "EXPORT"];
  if (!result?.data) return <ListingPanel result={result} columns={[]} page={page} setPage={setPage} />;
  return <>
    {!result.data.items.length && <p>No roles match.</p>}
    {result.data.items.map(role => {
      const entries = role.permissions as MatrixEntry[];
      const modules = [...new Set(entries.map(entry => entry.module))];
      return <section key={String(role.roleId)} className={panel}>
        <div className="mb-4 flex justify-between"><h2 className="font-semibold">{text(role.roleName)}</h2>
          <a href={"/roles/" + role.roleId} className="text-sm font-semibold text-action">View or edit grants</a></div>
        {editable && !role.isProtected ? <MatrixEditor key={String(role.roleId) + ":" + role.revision} role={role} entries={entries} onSave={onSave} />
        : <Table rows={modules.map(module => ({ id: module, module, ...Object.fromEntries(actions.map(action => {
          const entry = entries.find(item => item.module === module && item.action === action);
          return [action, entry ? entry.granted : "—"];
        })) }))} columns={["module", ...actions]} />}
      </section>;
    })}
    {(result.data.pagination?.totalPages ?? 0) > 1 && <div className="flex items-center gap-3">
      <button className={secondary} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page}</span>
      <button className={secondary} disabled={page >= result.data.pagination!.totalPages} onClick={() => setPage(page + 1)}>Next</button>
    </div>}
  </>;
}

export function AdminArea({ section }: { section: string }) {
  return <div key={section} className="mt-5 space-y-5">{section === "branches" || section === "employees"
    ? <Directory key={section} employees={section === "employees"} /> : <ReportPage key={section} section={section} />}</div>;
}

export function BusinessArea({ session, section }: { session: Session; section: "customers" | "loans" }) {
  const customers = section === "customers";
  const actions = session.access.permissions.find(p => p.module === (customers ? "CUSTOMER" : "LOAN"))?.actions ?? [];
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Row>();
  const activeEdit = actions.includes("EDIT") ? edit : undefined;
  const path = "/" + section;
  const listed = useList(actions.includes("VIEW") ? path + "?page=" + page : "", version);
  const branches = useList(customers && actions.includes("CREATE") ? "/workspace/branches" : "")?.data?.items ?? [];
  async function mutate(row: Row, method: string) {
    setBusy(true);
    setError("");
    try {
      await api(path + "/" + row.id + (customers ? "" : "/approve"), body(method, {}));
      setVersion(value => value + 1);
    } catch (error) { setError(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <div className="mt-5 space-y-5">
    <h1 className="text-3xl font-bold">{customers ? "Customers" : "Loans"}</h1>
    {customers && (actions.includes("CREATE") || activeEdit) && <form key={String(activeEdit?.id ?? "new")} className={panel + " grid gap-3 sm:grid-cols-2"} onSubmit={event => void submit(event, async fields => {
      const value = Object.fromEntries(fields);
      await api(path + (activeEdit ? "/" + activeEdit.id : ""), body(activeEdit ? "PUT" : "POST", { ...value, email: value.email || null }));
      setEdit(undefined);
      setVersion(current => current + 1);
    }, setBusy, setError)}>
      <h2 className="font-semibold sm:col-span-2">{activeEdit ? "Edit customer" : "Add customer"}</h2>
      <label className="text-sm font-semibold">Customer name<input name="name" defaultValue={activeEdit ? text(activeEdit.name) : ""} className={field} required maxLength={100} /></label>
      <label className="text-sm font-semibold">Email<input name="email" type="email" defaultValue={String(activeEdit?.email ?? "")} className={field} /></label>
      {!activeEdit && <Choices name="branchId" label="Branch" rows={branches} empty="Select a branch" />}
      <div className="flex items-end gap-2"><button className={button} disabled={busy}>Save customer</button>{activeEdit && <button type="button" className={secondary} onClick={() => setEdit(undefined)}>Cancel</button>}</div>
    </form>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {actions.includes("VIEW") && <ListingPanel result={listed} page={page} setPage={setPage}
      columns={customers ? ["name", "email", "branchId"] : ["id", "branchId", "amount", "requiredApprovalLevel", "status"]}
      action={row => <div className="flex gap-2">
        {customers && actions.includes("EDIT") && <button className={secondary} onClick={() => setEdit(row)}>Edit</button>}
        {customers && actions.includes("DELETE") && <button className={secondary} disabled={busy} onClick={() => { if (confirm("Delete this customer?")) void mutate(row, "DELETE"); }}>Delete</button>}
        {!customers && actions.includes("APPROVE") && row.status === "PENDING" && <button className={secondary} disabled={busy} onClick={() => void mutate(row, "POST")}>Approve</button>}
      </div>} />}
    {!actions.includes("VIEW") && !actions.includes("CREATE") && <p>Ask an administrator for access to view these records.</p>}
  </div>;
}
