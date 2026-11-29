import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { z } from "zod";
import { api, ApiError } from "./api";

type Scope = "ASSIGNED_BRANCH" | "SELECTED_BRANCHES" | "ALL_BRANCHES";
type Role = {
  id: string; name: string; description: string; status: "ACTIVE" | "INACTIVE";
  branchScope: Scope; isProtected: boolean; userCount: number; createdAt: string; revision: number;
};
type Detail = Role & {
  selectedBranchIds: string[]; approvalLevel: number; approvalLimit: string | null; permissions: Permission[];
};
type Pagination = { page: number; limit: number; total: number; totalPages: number };
type Page<T> = { items: T[]; pagination: Pagination };
type Permission = { module: string; actions: string[] };
type Branch = { id: string; name: string; code: string; status: string };

const scopes = {
  ASSIGNED_BRANCH: "Assigned branch", SELECTED_BRANCHES: "Selected branches", ALL_BRANCHES: "All branches",
} as const;
const modules: Record<string, string> = {
  DASHBOARD: "Dashboard", CUSTOMER: "Customers", MEMBERSHIP: "Membership", SAVINGS: "Savings",
  RD: "RD", LOAN: "Loans", CHITTY: "Chitty", REPORTS: "Reports",
};
const actions = ["VIEW", "CREATE", "EDIT", "DELETE", "APPROVE", "EXPORT"];
const field = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 focus:outline-2 focus:-outline-offset-1 focus:outline-action";
const primary = "inline-flex items-center justify-center rounded-lg bg-action px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60";
const secondary = "inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-50";
const panel = "rounded-xl border border-slate-200 bg-white";

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

export function RoleList() {
  const location = useLocation();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [scope, setScope] = useState("");
  const [sort, setSort] = useState("name:asc");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<Page<Role>>();
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [updating, setUpdating] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setResult(undefined);
    setError("");
    const [sortBy, sortOrder] = sort.split(":");
    const params = new URLSearchParams({ search, sortBy, sortOrder, page: String(page) });
    if (status) params.set("status", status);
    if (scope) params.set("branchScope", scope);
    api<Page<Role>>(`/roles?${params}`, { signal: controller.signal }).then(setResult).catch(reason => {
      if (!controller.signal.aborted) setError(errorMessage(reason));
    });
    return () => controller.abort();
  }, [search, status, scope, sort, page, refresh]);

  async function updateStatus(role: Role) {
    const next = role.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    if (next === "INACTIVE" && !window.confirm(`Deactivate “${role.name}”? Employees assigned to this role will lose access until it is activated again.`)) return;

    setUpdating(true);
    setActionError("");
    setFeedback("");
    try {
      await api(`/roles/${role.id}/status`, {
        method: "PATCH", body: JSON.stringify({ status: next, expectedRevision: role.revision }),
      });
      setFeedback(`Role “${role.name}” ${next === "ACTIVE" ? "activated" : "deactivated"}.`);
      setPage(1);
      setRefresh(value => value + 1);
    } catch (reason) {
      setActionError(errorMessage(reason));
      if (reason instanceof ApiError && (reason.status === 409 || reason.status === 404)) setRefresh(value => value + 1);
    } finally {
      setUpdating(false);
    }
  }

  return <>
    <div className="mt-2 flex flex-wrap items-center justify-between gap-4">
      <h1 className="text-3xl font-bold tracking-tight">Roles &amp; Permissions</h1>
      <div className="flex gap-2">
        <a className={secondary} href={"/api/v1/reports/role-summary/export?" + new URLSearchParams({
          search, ...(status && { status }), ...(scope && { branchScope: scope }), sortBy: sort.split(":")[0], sortOrder: sort.split(":")[1],
        })}>Export CSV</a>
        <Link className={primary} to="/roles/new">Create role</Link>
      </div>
    </div>
    {actionError && <p role="alert" className="mt-5 rounded-lg bg-red-50 p-3 text-red-800">{actionError}</p>}
    {(feedback || typeof location.state?.createdName === "string") &&
      <p role="status" className="mt-5 rounded-lg bg-green-50 p-3 text-green-800">
        {feedback || `Role “${location.state.createdName}” created.`}
      </p>}
    <section className={panel + " mt-6 overflow-hidden"} aria-label="Roles">
      <div className="grid gap-3 border-b border-slate-200 p-4 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
        <label className="text-sm font-semibold">Search roles
          <input type="search" maxLength={100} className={field + " mt-1"} placeholder="Role name" value={search}
            onChange={event => { setSearch(event.target.value); setPage(1); }} />
        </label>
        <label className="text-sm font-semibold">Status
          <select className={field + " mt-1"} value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
            <option value="">All statuses</option><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option>
          </select>
        </label>
        <label className="text-sm font-semibold">Branch scope
          <select className={field + " mt-1"} value={scope} onChange={event => { setScope(event.target.value); setPage(1); }}>
            <option value="">All scopes</option>
            {Object.entries(scopes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold">Sort by
          <select className={field + " mt-1"} value={sort} onChange={event => { setSort(event.target.value); setPage(1); }}>
            <option value="name:asc">Name A–Z</option><option value="name:desc">Name Z–A</option>
            <option value="createdAt:desc">Newest first</option><option value="createdAt:asc">Oldest first</option>
            <option value="userCount:desc">Most users</option><option value="userCount:asc">Fewest users</option>
          </select>
        </label>
      </div>
      {error ? <p role="alert" className="p-5 text-red-700">{error}</p>
        : !result ? <p role="status" className="p-5 text-slate-600">Loading roles…</p>
          : !result.items.length ? <p className="p-5 text-slate-600">No roles match these filters.</p>
            : <div className="overflow-x-auto"><table className="min-w-[700px] w-full text-left text-sm">
              <thead className="bg-slate-50 text-slate-600"><tr>
                <th scope="col" className="px-5 py-3">Role name</th><th scope="col" className="px-5 py-3">Branch scope</th>
                <th scope="col" className="px-5 py-3">Users assigned</th><th scope="col" className="px-5 py-3">Status</th>
                <th scope="col" className="px-5 py-3">Created</th><th scope="col" className="px-5 py-3">Actions</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">{result.items.map(role => <tr key={role.id}>
                <td className="px-5 py-4">
                  <div className="font-semibold">{role.name}</div>
                  {role.description && <div className="mt-1 max-w-xs break-words text-slate-600">{role.description}</div>}
                </td>
                <td className="px-5 py-4">{scopes[role.branchScope]}</td>
                <td className="px-5 py-4">{role.userCount}</td>
                <td className="px-5 py-4"><span className={role.status === "ACTIVE" ? "text-green-800" : "text-slate-600"}>{role.status === "ACTIVE" ? "Active" : "Inactive"}</span></td>
                <td className="px-5 py-4">{new Intl.DateTimeFormat("en-IN", { dateStyle: "medium" }).format(new Date(role.createdAt))}</td>
                <td className="px-5 py-4">
                  <div className="flex flex-wrap items-center gap-2">
                  <Link className={secondary} to={`/roles/${role.id}`} aria-label={`View ${role.name}`}>View</Link>
                  {!role.isProtected && <Link className={secondary} to={`/roles/${role.id}/edit`} aria-label={`Edit ${role.name}`}>Edit</Link>}
                  <Link className={secondary} to={`/roles/${role.id}/clone`} aria-label={`Clone ${role.name}`}>Clone</Link>
                  {role.isProtected ? <span className="text-slate-600">Protected</span>
                    : <button className={secondary} disabled={updating} onClick={() => void updateStatus(role)}
                        aria-label={`${role.status === "ACTIVE" ? "Deactivate" : "Activate"} ${role.name}`}>
                      {role.status === "ACTIVE" ? "Deactivate" : "Activate"}
                    </button>}
                  </div>
                </td>
              </tr>)}</tbody>
            </table></div>}
      {result && result.pagination.totalPages > 1 && <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3">
        <span className="text-sm">Page {page} of {result.pagination.totalPages}</span>
        <div className="flex gap-2">
          <button className={secondary} disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          <button className={secondary} disabled={page >= result.pagination.totalPages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </div>}
    </section>
  </>;
}

const roleForm = z.object({
  name: z.string().trim().min(1, "Enter a role name.").max(100),
  description: z.string().max(500),
  status: z.enum(["ACTIVE", "INACTIVE"]),
  branchScope: z.enum(["ASSIGNED_BRANCH", "SELECTED_BRANCHES", "ALL_BRANCHES"]),
  approvalLevel: z.string().regex(/^\d+$/, "Enter a whole number of 0 or more.").refine(value => Number.isSafeInteger(Number(value)), "Enter a smaller level."),
  approvalLimit: z.string().regex(/^(?:|(?:0|[1-9]\d{0,31})(?:\.\d{1,2})?)$/, "Enter a nonnegative amount with up to two decimal places."),
});

async function branchOptions(signal: AbortSignal) {
  const branches: Branch[] = [];
  let page = 1;
  let totalPages: number;
  do {
    const result = await api<Page<Branch>>(`/branches?limit=100&page=${page}`, { signal });
    branches.push(...result.items.filter(branch => branch.status === "ACTIVE"));
    totalPages = result.pagination.totalPages;
    page++;
  } while (page <= totalPages);
  return branches;
}

export function RoleForm({ role }: { role?: Detail }) {
  const navigate = useNavigate();
  const [catalogue, setCatalogue] = useState<Permission[]>();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [optionsError, setOptionsError] = useState("");
  const [error, setError] = useState("");
  const [grants, setGrants] = useState<Record<string, string[]>>(() => Object.fromEntries(role?.permissions.map(({ module, actions }) => [module, actions]) ?? []));
  const [branchIds, setBranchIds] = useState<string[]>(role?.selectedBranchIds ?? []);
  const { register, handleSubmit, watch, formState: { errors, isSubmitting } } = useForm<z.infer<typeof roleForm>>({
    resolver: zodResolver(roleForm), defaultValues: {
      name: role?.name ?? "", description: role?.description ?? "", status: role?.status ?? "ACTIVE",
      branchScope: role?.branchScope ?? "ASSIGNED_BRANCH", approvalLevel: String(role?.approvalLevel ?? 0), approvalLimit: role?.approvalLimit ?? "",
    },
  });
  const scope = watch("branchScope");
  useEffect(() => {
    const controller = new AbortController();
    Promise.all([api<{ items: Permission[] }>("/permissions", { signal: controller.signal }), branchOptions(controller.signal)])
      .then(([permissions, options]) => { setCatalogue(permissions.items); setBranches(options); })
      .catch(reason => { if (!controller.signal.aborted) setOptionsError(errorMessage(reason)); });
    return () => controller.abort();
  }, []);

  return <>
    <h1 className="mt-2 text-3xl font-bold tracking-tight">{role ? "Edit role" : "Create role"}</h1>
    <form noValidate className="mt-6 space-y-5" onSubmit={handleSubmit(async values => {
      setError("");
      const permissions = Object.entries(grants).filter(([, selected]) => selected.length)
        .map(([module, actions]) => ({ module, actions }));
      if (!permissions.length) { setError("Select at least one permission."); return; }
      if (values.branchScope === "SELECTED_BRANCHES" && !branchIds.length) {
        setError("Select at least one branch."); return;
      }
      try {
        const { role: saved } = await api<{ role: Role }>(role ? `/roles/${role.id}` : "/roles", {
          method: role ? "PUT" : "POST", body: JSON.stringify({
            ...values, ...(role && { expectedRevision: role.revision }), approvalLevel: Number(values.approvalLevel), approvalLimit: values.approvalLimit || null, permissions,
            selectedBranchIds: values.branchScope === "SELECTED_BRANCHES" ? branchIds : [],
          }),
        });
        if (role) navigate(`/roles/${saved.id}`, { replace: true, state: { message: "Role updated." } });
        else navigate("/roles", { replace: true, state: { createdName: saved.name } });
      } catch (reason) { setError(errorMessage(reason)); }
    })}>
      <section className={panel + " p-5 sm:p-6"}>
        <h2 className="text-lg font-semibold">Role information</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-[2fr_1fr]">
          <label className="text-sm font-semibold">Role name<input className={field + " mt-1"} maxLength={100} {...register("name")} />
            {errors.name && <span role="alert" className="mt-1 block text-red-700">{errors.name.message}</span>}
          </label>
          <label className="text-sm font-semibold">Status
            <select className={field + " mt-1"} {...register("status")}><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select>
          </label>
          <label className="text-sm font-semibold sm:col-span-2">Description <span className="font-normal text-slate-500">(optional)</span>
            <textarea className={field + " mt-1"} rows={3} maxLength={500} {...register("description")} />
          </label>
        </div>
      </section>
      <section className={panel + " p-5 sm:p-6"}>
        <h2 className="text-lg font-semibold">Permission matrix</h2>
        {optionsError ? <p role="alert" className="mt-3 text-red-700">{optionsError}</p>
          : !catalogue ? <p role="status" className="mt-3 text-slate-600">Loading permissions…</p>
            : <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[560px] text-sm">
              <thead><tr className="border-b border-slate-200 text-slate-600">
                <th scope="col" className="py-2 text-left">Module</th>
                {actions.map(action => <th scope="col" className="px-2 py-2 text-center capitalize" key={action}>{action.toLowerCase()}</th>)}
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {[...catalogue].sort((a, b) => Object.keys(modules).indexOf(a.module) - Object.keys(modules).indexOf(b.module)).map(({ module, actions: supported }) => (
                  <tr key={module}><th scope="row" className="py-3 text-left font-medium">{modules[module] ?? module}</th>
                    {actions.map(action => <td key={action} className="px-2 text-center">
                      {supported.includes(action) ? <input type="checkbox" aria-label={`${modules[module] ?? module} ${action.toLowerCase()}`}
                        className="size-4 accent-action" checked={grants[module]?.includes(action) ?? false}
                        onChange={event => {
                          const checked = event.target.checked;
                          setGrants(current => ({ ...current, [module]: checked
                            ? [...(current[module] ?? []), action] : (current[module] ?? []).filter(item => item !== action) }));
                        }} /> : <span className="text-slate-400" aria-label="Unavailable">—</span>}
                    </td>)}
                  </tr>
                ))}
              </tbody>
            </table></div>}
      </section>
      <section className={panel + " p-5 sm:p-6"}>
        <h2 className="text-lg font-semibold">Branch access</h2>
        <label className="mt-4 block max-w-sm text-sm font-semibold">Branch scope
          <select className={field + " mt-1"} {...register("branchScope", { onChange: () => setBranchIds([]) })}>
            {Object.entries(scopes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        {scope === "SELECTED_BRANCHES" && <fieldset className="mt-4 space-y-2">
          <legend className="text-sm font-semibold">Available branches</legend>
          {!branches.length && <p className="text-sm text-slate-600">There are no active branches to select.</p>}
          {branches.map(branch => <label className="flex items-center gap-2 text-sm" key={branch.id}>
            <input type="checkbox" className="size-4 accent-action" checked={branchIds.includes(branch.id)}
              onChange={() => setBranchIds(current => current.includes(branch.id) ? current.filter(id => id !== branch.id) : [...current, branch.id])} />
            {branch.name} ({branch.code})
          </label>)}
        </fieldset>}
      </section>
      <section className={panel + " p-5 sm:p-6"}>
        <h2 className="text-lg font-semibold">Approval settings</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-semibold">Approval level
            <input className={field + " mt-1"} inputMode="numeric" {...register("approvalLevel")} />
            {errors.approvalLevel && <span role="alert" className="mt-1 block text-red-700">{errors.approvalLevel.message}</span>}
          </label>
          <label className="text-sm font-semibold">Approval limit (INR) <span className="font-normal text-slate-500">(optional)</span>
            <input className={field + " mt-1"} inputMode="decimal" {...register("approvalLimit")} />
            {errors.approvalLimit && <span role="alert" className="mt-1 block text-red-700">{errors.approvalLimit.message}</span>}
          </label>
        </div>
      </section>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="flex justify-end gap-3">
        <Link className={secondary} to={role ? `/roles/${role.id}` : "/roles"}>Cancel</Link>
        <button className={primary} disabled={isSubmitting || !catalogue}>{isSubmitting ? "Saving…" : "Save role"}</button>
      </div>
    </form>
  </>;
}

export function RolePage({ mode }: { mode: "view" | "edit" | "clone" }) {
  const { id } = useParams();
  const [loaded, setLoaded] = useState<{ id: string; role: Detail }>();
  const [failure, setFailure] = useState<{ id: string; message: string }>();
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    api<{ role: Detail }>(`/roles/${id}`, { signal: controller.signal })
      .then(({ role }) => { if (!controller.signal.aborted) setLoaded({ id, role }); })
      .catch(error => { if (!controller.signal.aborted) setFailure({ id, message: errorMessage(error) }); });
    return () => controller.abort();
  }, [id, mode]);

  if (failure && failure.id === id) return <p className="mt-4 text-red-700" role="alert">{failure.message}</p>;
  if (!loaded || loaded.id !== id) return <p className="mt-4" role="status">Loading role…</p>;
  const { role } = loaded;
  if (mode === "edit" && !role.isProtected) return <RoleForm key={role.id + ":" + role.revision} role={role} />;
  if (mode === "clone") return <CloneRole key={role.id + ":" + role.revision} role={role} />;
  return <RoleDetails role={role} />;
}

function RoleDetails({ role }: { role: Detail }) {
  const location = useLocation();
  const [branches, setBranches] = useState<Branch[]>([]);
  useEffect(() => {
    if (!role.selectedBranchIds.length) return;
    const controller = new AbortController();
    branchOptions(controller.signal).then(setBranches).catch(() => {});
    return () => controller.abort();
  }, [role.selectedBranchIds]);
  const branchNames = role.selectedBranchIds.map(id => branches.find(branch => branch.id === id)?.name ?? id);
  return <>
    <Link className="mt-3 inline-block text-sm font-semibold text-action" to="/roles">All roles</Link>
    <div className="mt-3 flex flex-wrap items-center justify-between gap-4">
      <h1 className="text-3xl font-bold tracking-tight">{role.name}</h1>
      <div className="flex gap-3">
        <Link className={secondary} to={`/roles/${role.id}/clone`}>Clone role</Link>
        {!role.isProtected && <Link className={primary} to={`/roles/${role.id}/edit`}>Edit role</Link>}
      </div>
    </div>
    {typeof location.state?.message === "string" &&
      <p role="status" className="mt-5 rounded-lg bg-green-50 p-3 text-green-800">{location.state.message}</p>}
    <section className={panel + " mt-6 p-6"}>
      <h2 className="text-lg font-semibold">Role information</h2>
      {role.description && <p className="mt-2 break-words text-slate-600">{role.description}</p>}
      <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div><dt className="text-sm text-slate-600">Status</dt><dd>{role.status === "ACTIVE" ? "Active" : "Inactive"}{role.isProtected && " · Protected"}</dd></div>
        <div><dt className="text-sm text-slate-600">Users assigned</dt><dd>{role.userCount}</dd></div>
        <div><dt className="text-sm text-slate-600">Branch scope</dt><dd>{scopes[role.branchScope]}{branchNames.length > 0 && <p>{branchNames.join(", ")}</p>}</dd></div>
        <div><dt className="text-sm text-slate-600">Approval level</dt><dd>{role.approvalLevel}</dd></div>
        <div><dt className="text-sm text-slate-600">Approval limit (INR)</dt><dd>{role.approvalLimit ?? "Unset"}</dd></div>
      </dl>
    </section>
    <section className={panel + " mt-5 p-6"}>
      <h2 className="text-lg font-semibold">Granted permissions</h2>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2">
        {role.permissions.map(({ module, actions }) => <div key={module}>
          <dt className="font-semibold">{modules[module] ?? module}</dt>
          <dd className="capitalize text-slate-600">{actions.map(action => action.toLowerCase()).join(", ")}</dd>
        </div>)}
      </dl>
    </section>
  </>;
}

function CloneRole({ role }: { role: Detail }) {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return <>
    <h1 className="mt-2 text-3xl font-bold tracking-tight">Clone role</h1>
    <form className={panel + " mt-6 max-w-xl space-y-5 p-6"} onSubmit={async event => {
      event.preventDefault();
      setError("");
      if (!name.trim()) { setError("Enter a new role name."); return; }
      setBusy(true);
      try {
        const { role: saved } = await api<{ role: Detail }>(`/roles/${role.id}/clone`, {
          method: "POST", body: JSON.stringify({ name: name.trim(), expectedRevision: role.revision }),
        });
        navigate(`/roles/${saved.id}`, { replace: true, state: { message: "Role cloned." } });
      } catch (reason) { setError(errorMessage(reason)); }
      finally { setBusy(false); }
    }}>
      <p className="text-slate-600">Copy the permissions and settings from <strong>{role.name}</strong>. The new role starts inactive with zero assigned users.</p>
      <label className="block text-sm font-semibold">New role name
        <input className={field + " mt-1"} value={name} maxLength={100} onChange={event => setName(event.target.value)} />
      </label>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-3">
        <Link className={secondary} to={`/roles/${role.id}`}>Cancel</Link>
        <button className={primary} disabled={busy}>{busy ? "Cloning…" : "Clone role"}</button>
      </div>
    </form>
  </>;
}
