import type { SessionUser } from "@contracts/library";

const TOKEN_KEY = "library-atlas-token";
export const getToken = () => localStorage.getItem(TOKEN_KEY);

export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const response = await fetch(`/api${path}`, {
    ...options,
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}`, "X-Session-Token": token } : {}),
      ...options.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401) localStorage.removeItem(TOKEN_KEY);
    throw new Error(body.error || "请求暂时无法完成，请稍后重试");
  }
  return body as T;
}

export async function login(account: string, password: string): Promise<{ token: string; user: SessionUser }> {
  const result = await api<{ token: string; user: SessionUser }>("/auth/login", {
    method: "POST", body: JSON.stringify({ account, password }),
  });
  localStorage.setItem(TOKEN_KEY, result.token);
  return result;
}

export function post<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
}

export function patch<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: "PATCH", body: JSON.stringify(body) });
}
