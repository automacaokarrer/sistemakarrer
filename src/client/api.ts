export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export const NETWORK_ERROR = "Sem resposta do sistema. Verifique a internet e tente de novo.";

/** Pedido sem resposta (rede caiu, sistema sendo atualizado): leitura tenta mais uma vez; o erro nunca aparece em inglês. */
async function request(path: string, init: RequestInit): Promise<Response> {
  const read = !init.method || init.method === "GET";
  try { return await fetch(path, init); } catch (reason) {
    if (reason instanceof DOMException && reason.name === "AbortError") throw reason;
    if (read) {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      try { return await fetch(path, init); } catch { /* cai no erro abaixo */ }
    }
    throw new ApiError(NETWORK_ERROR, 0);
  }
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await request(path, {
    ...init,
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...init?.headers,
    },
  });

  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) {
    if (response.status === 401 && /^Sessão expirada/.test(payload?.error ?? "")) reloadToSignIn();
    throw new ApiError(payload?.error ?? "Não foi possível concluir a operação.", response.status);
  }
  return payload as T;
}

/** A sessão dura 12 h. Com a aba aberta além disso, as telas ficavam com "Sessão expirada" sem saída: recarrega uma vez para cair no login. */
function reloadToSignIn(): void {
  try {
    const last = Number(sessionStorage.getItem("karrer.session-reload") ?? 0);
    if (Date.now() - last < 30_000) return;
    sessionStorage.setItem("karrer.session-reload", String(Date.now()));
  } catch { /* sem sessionStorage: recarrega mesmo assim */ }
  window.setTimeout(() => window.location.reload(), 300);
}

export async function downloadApi(path: string): Promise<Blob> {
  const response = await fetch(path, { cache: "no-store", credentials: "same-origin" });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null;
    throw new ApiError(payload?.error ?? "Não foi possível baixar o arquivo.", response.status);
  }
  return response.blob();
}

export function downloadFile(path: string, filename: string): void {
  const link = window.document.createElement("a");
  link.href = path;
  link.download = filename;
  link.style.display = "none";
  window.document.body.appendChild(link);
  link.click();
  link.remove();
}

export function initials(name: string | null | undefined): string {
  if (!name) return "?";
  return name
    .split(" · ")[0] // "🙏 · (92) 9…": o telefone anexado ao nome não entra nas iniciais
    .trim()
    .split(/\s+/)
    .filter((part) => /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(part))
    .slice(0, 2)
    // Por pontos de código: part[0] quebrava emoji (par substituto) e aparecia como "�".
    .map((part) => Array.from(part)[0]?.toUpperCase() ?? "")
    .join("") || "?";
}

export function formatTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  }
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

export function formatResponseDuration(minutes: number | null): string {
  if (minutes === null || !Number.isFinite(minutes) || minutes < 0) return "—";
  if (minutes < 0.1) return "< 0,1 min";
  // Abaixo de 10 minutos a casa decimal informa (4,3 min); acima dela só polui um número que é média (41 min, não 40,6 min).
  if (minutes < 10) return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(minutes)} min`;
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const totalMinutes = Math.round(minutes);
  return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}min`;
}
