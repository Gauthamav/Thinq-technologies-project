export interface Session {
  user: { id: string; name: string; email: string };
  access: {
    roleName: string;
    isSystemAdmin: boolean;
    permissions: { module: string; actions: string[] }[];
  };
}

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch("/api/v1" + path, {
    ...options,
    credentials: "same-origin",
    headers: { ...(options?.body && { "Content-Type": "application/json" }), ...Object.fromEntries(new Headers(options?.headers)) },
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const accessErrors = ["ADMIN_REQUIRED", "PERMISSION_DENIED", "ACCOUNT_INACTIVE", "ROLE_INACTIVE", "BRANCH_ACCESS_DENIED"];
    if (!path.startsWith("/auth/") && (response.status === 401 || (response.status === 403 && accessErrors.includes(result?.error?.code)))) {
      window.dispatchEvent(new Event("erp-access-changed"));
    }
    throw new ApiError(result?.error?.message ?? "The API is unavailable. Try again.", response.status);
  }
  return result;
}
