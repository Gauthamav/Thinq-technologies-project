import { zodResolver } from "@hookform/resolvers/zod";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { useForm } from "react-hook-form";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { z } from "zod";
import { api, ApiError } from "./api";
import type { Session } from "./api";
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

function Workspace({ session, onLogout, children }: { session: Session; onLogout: () => void; children?: ReactNode }) {
  const [logoutError, setLogoutError] = useState("");
  const [busy, setBusy] = useState(false);
  const admin = session.access.isSystemAdmin;

  return (
    <div className="min-h-screen">
      <header className="bg-ink text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 py-4">
          <span className="text-lg font-semibold">Financial ERP</span>
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-sm text-slate-200">{session.user.name}</span>
            <button className={button} disabled={busy} onClick={async () => {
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
      <main className="mx-auto max-w-6xl px-6 py-10">
        {logoutError && <p role="alert" className="mb-5 text-red-800">{logoutError}</p>}
        <p className="text-sm font-semibold text-action">{admin ? "Access Control" : session.access.roleName}</p>
        {admin ? (children ?? <RoleList />) : (
          <>
          <h1 className="mt-2 text-3xl font-bold">Employee workspace</h1>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2">
            {session.access.permissions.map(permission => (
              <li key={permission.module} className="rounded-xl border border-slate-200 bg-white p-5">
                <h2 className="font-semibold">{permission.module}</h2>
                <p className="mt-1 text-sm text-slate-600">{permission.actions.join(", ")}</p>
              </li>
            ))}
          </ul>
          </>
        )}
      </main>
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
      <Route path="/workspace" element={session && home !== "/workspace" ? <Navigate to={home} replace /> : workspace} />
      <Route path="*" element={<Navigate to={session ? home : "/login"} replace />} />
    </Routes>
  );
}

createRoot(document.getElementById("root")!).render(<BrowserRouter><App /></BrowserRouter>);
