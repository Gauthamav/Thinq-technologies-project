import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useForm } from "react-hook-form";
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes } from "react-router-dom";
import { z } from "zod";
import { api, ApiError } from "./api";
import type { Session } from "./api";
import { AdminArea, adminLinks, BusinessArea, EmployeePage } from "./admin";
import { RoleForm, RoleList, RolePage } from "./roles";
import "./index.css";

const schema = z.object({
  email: z.string().trim().email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
});
const button = "rounded-lg bg-action px-4 py-2.5 font-semibold text-white hover:bg-blue-700 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-action";
const input = "mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-slate-900 focus:outline-2 focus:-outline-offset-1 focus:outline-action";

function Login({ onLogin }: { onLogin: (session: Session) => void }) {
  const [message, setMessage] = useState("");
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
  });

  return (
    <main className="grid min-h-screen place-items-center bg-[#f8f9ff] px-5 py-12">
      <section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm sm:p-10">
        <div className="mb-8 flex items-center gap-3 font-semibold">
          <div className="grid size-10 place-items-center rounded-lg bg-ink text-white" aria-hidden="true">F</div>
          Financial ERP
        </div>
        <h1 className="text-3xl font-bold tracking-tight">Sign in</h1>
        <p className="mt-2 text-slate-600">Use your work email to access your workspace.</p>
        <form className="mt-7 space-y-5" noValidate onSubmit={handleSubmit(async credentials => {
          setMessage("");
          try {
            onLogin(await api<Session>("/auth/login", { method: "POST", body: JSON.stringify(credentials) }));
          } catch (error) {
            setMessage(error instanceof Error ? error.message : "Sign-in failed. Try again.");
          }
        })}>
          <div>
            <label htmlFor="email" className="block text-sm font-semibold">Work email</label>
            <input id="email" className={input} type="email" autoComplete="username"
              aria-invalid={!!errors.email} aria-describedby={errors.email ? "email-error" : undefined} {...register("email")} />
            {errors.email && <p id="email-error" className="mt-1 text-sm text-red-700">{errors.email.message}</p>}
          </div>
          <div>
            <label htmlFor="password" className="block text-sm font-semibold">Password</label>
            <input id="password" className={input} type="password" autoComplete="current-password"
              aria-invalid={!!errors.password} aria-describedby={errors.password ? "password-error" : undefined} {...register("password")} />
            {errors.password && <p id="password-error" className="mt-1 text-sm text-red-700">{errors.password.message}</p>}
          </div>
          {message && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{message}</p>}
          <button className={button + " w-full"} disabled={isSubmitting}>{isSubmitting ? "Signing in…" : "Sign in"}</button>
        </form>
      </section>
    </main>
  );
}

function Sidebar({ session, onNavigate }: { session: Session; onNavigate?: () => void }) {
  const admin = session.access.isSystemAdmin;
  const access = adminLinks.slice(0, 3);
  const organization = adminLinks.slice(3, 5);
  const activity = adminLinks.slice(5);
  const operations = ([
    ["customers", "Customers", "CUSTOMER"], ["loans", "Loans", "LOAN"],
  ] as const).filter(([, , module]) => session.access.permissions.some(permission => permission.module === module));
  const nav = (links: readonly (readonly [string, string, ...string[]])[]) => links.map(([path, label]) =>
    <NavLink key={path} onClick={onNavigate} className={({ isActive }) =>
      "block rounded-lg px-3 py-2.5 text-sm font-medium " +
      (isActive ? "bg-white text-ink" : "text-slate-200 hover:bg-white/10 hover:text-white")} to={"/" + path}>{label}</NavLink>);

  return <div className="flex min-h-full flex-col px-4 py-5 text-white">
    <Link to={admin ? "/roles" : "/workspace"} onClick={onNavigate} className="mb-7 flex items-center gap-3 px-2 font-semibold">
      <span aria-hidden="true" className="grid size-9 place-items-center rounded-lg bg-white/15">F</span>
      Financial ERP
    </Link>
    <nav aria-label="Workspace navigation" className="space-y-5">
      {admin ? <>
        <div><p className="mb-1 px-3 text-xs font-semibold text-slate-300">Access Control</p>{nav(access)}</div>
        <div><p className="mb-1 px-3 text-xs font-semibold text-slate-300">Organization</p>{nav(organization)}</div>
        <div><p className="mb-1 px-3 text-xs font-semibold text-slate-300">Activity</p>{nav(activity)}</div>
      </> : <div>{nav([["workspace", "Employee Dashboard"]])}</div>}
      {operations.length > 0 && <div>
        <p className="mb-1 px-3 text-xs font-semibold text-slate-300">Operations</p>{nav(operations)}
      </div>}
    </nav>
  </div>;
}

function Workspace({ session, onLogout, children }: { session: Session; onLogout: () => void; children?: ReactNode }) {
  const [logoutError, setLogoutError] = useState("");
  const [busy, setBusy] = useState(false);
  const menu = useRef<HTMLDialogElement>(null);
  const admin = session.access.isSystemAdmin;

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-screen overflow-y-auto bg-ink lg:block">
        <Sidebar session={session} />
      </aside>
      <dialog ref={menu} aria-label="Workspace menu"
        className="fixed inset-y-0 left-0 right-auto m-0 h-dvh max-h-none w-[min(18rem,85vw)] overflow-y-auto bg-ink text-white shadow-xl backdrop:bg-slate-950/45 lg:hidden">
        <button type="button" aria-label="Close menu" className="absolute right-3 top-3 rounded px-2 py-1 text-xl hover:bg-white/10"
          onClick={() => menu.current?.close()}>×</button>
        <Sidebar session={session} onNavigate={() => menu.current?.close()} />
      </dialog>
      <div className="min-w-0">
        <header className="border-b border-slate-200 bg-white">
          <div className="flex min-h-16 items-center justify-between gap-4 px-4 py-3 sm:px-8">
            <div className="flex items-center gap-3">
              <button type="button" className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold lg:hidden"
                onClick={() => menu.current?.showModal()} aria-haspopup="dialog">Menu</button>
              <span className="hidden text-sm font-semibold text-slate-600 sm:block">{admin ? "Administration" : "Employee workspace"}</span>
            </div>
            <div className="flex items-center gap-3">
              <div className="hidden text-right sm:block">
                <div className="text-sm font-semibold">{session.user.name}</div>
                <div className="text-xs text-slate-600">{session.access.roleName}</div>
              </div>
              <button className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60" disabled={busy} onClick={async () => {
                setBusy(true);
                setLogoutError("");
                try {
                  await api("/auth/logout", { method: "POST" });
                  onLogout();
                } catch (error) {
                  setLogoutError(error instanceof Error ? error.message : "Sign-out failed. Try again.");
                } finally {
                  setBusy(false);
                }
              }}>Sign out</button>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-7xl px-4 py-7 sm:px-8">
          {logoutError && <p role="alert" className="mb-5 text-red-800">{logoutError}</p>}
          {children ?? (admin ? <RoleList /> : (
            <>
              <h1 className="text-3xl font-bold">Employee Dashboard</h1>
              <p className="mt-2 text-slate-600">Signed in as {session.access.roleName}</p>
              <ul className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {session.access.permissions.map(permission => (
                  <li key={permission.module} className="rounded-xl border border-slate-200 bg-white p-5">
                    <h2 className="font-semibold">{permission.module === "CUSTOMER" ? <Link to="/customers" className="text-action">Customers</Link>
                      : permission.module === "LOAN" ? <Link to="/loans" className="text-action">Loans</Link> : permission.module}</h2>
                    <p className="mt-1 text-sm text-slate-600">{permission.actions.join(", ")}</p>
                  </li>
                ))}
              </ul>
            </>
          ))}
        </main>
      </div>
    </div>
  );
}

function App() {
  const [session, setSession] = useState<Session | null>();
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<Session>("/auth/me", { signal: controller.signal }).then(setSession).catch(error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && (error.status === 401 || error.status === 403)) setSession(null);
      else setFailure("Unable to load your session.");
    });
    return () => controller.abort();
  }, [attempt]);

  const signedIn = Boolean(session);
  useEffect(() => {
    if (!signedIn) return;
    let request: AbortController | undefined;
    const refreshSession = () => {
      request?.abort();
      const current = new AbortController();
      request = current;
      api<Session>("/auth/me", { signal: current.signal }).then(setSession).catch(error => {
        if (!current.signal.aborted && error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          setSession(null);
        }
      });
    };
    window.addEventListener("focus", refreshSession);
    window.addEventListener("erp-access-changed", refreshSession);
    return () => {
      window.removeEventListener("focus", refreshSession);
      window.removeEventListener("erp-access-changed", refreshSession);
      request?.abort();
    };
  }, [signedIn]);

  if (session === undefined) return (
    <main className="grid min-h-screen place-items-center">
      {failure ? <div className="space-y-4 text-center">
        <p role="alert">{failure}</p>
        <button className={button} onClick={() => { setFailure(""); setAttempt(value => value + 1); }}>Retry</button>
      </div> : <p role="status">Checking your session…</p>}
    </main>
  );

  const home = session?.access.isSystemAdmin ? "/roles" : "/workspace";
  const workspace = session
    ? <Workspace session={session} onLogout={() => setSession(null)} />
    : <Navigate to="/login" replace />;
  const adminPage = (content: ReactNode) => session?.access.isSystemAdmin
    ? <Workspace session={session} onLogout={() => setSession(null)}>{content}</Workspace>
    : <Navigate to={session ? "/workspace" : "/login"} replace />;
  return (
    <Routes>
      <Route path="/login" element={session ? <Navigate to={home} replace /> : <Login onLogin={setSession} />} />
      <Route path="/roles" element={session && home !== "/roles" ? <Navigate to={home} replace /> : workspace} />
      <Route path="/roles/new" element={adminPage(<RoleForm />)} />
      <Route path="/roles/:id" element={adminPage(<RolePage mode="view" />)} />
      <Route path="/roles/:id/edit" element={adminPage(<RolePage mode="edit" />)} />
      <Route path="/roles/:id/clone" element={adminPage(<RolePage mode="clone" />)} />
      {adminLinks.filter(([path]) => path !== "roles").map(([path]) =>
        <Route key={path} path={"/" + path} element={adminPage(<AdminArea section={path} />)} />)}
      <Route path="/employees/new" element={adminPage(<EmployeePage />)} />
      <Route path="/employees/:id" element={adminPage(<EmployeePage />)} />
      {(["customers", "loans"] as const).map(section =>
        <Route key={section} path={"/" + section} element={session
          ? <Workspace session={session} onLogout={() => setSession(null)}><BusinessArea key={section} session={session} section={section} /></Workspace>
          : <Navigate to="/login" replace />} />)}
      <Route path="/workspace" element={session && home !== "/workspace" ? <Navigate to={home} replace /> : workspace} />
      <Route path="*" element={<Navigate to={session ? home : "/login"} replace />} />
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(<BrowserRouter><App /></BrowserRouter>);
