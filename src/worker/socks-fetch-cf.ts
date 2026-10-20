const SOCKS_HOST = "p.webshare.io";
const SOCKS_PORT = 1080;

interface SocksEnv {
  WEBSHARE_USER?: string;
  WEBSHARE_PASS?: string;
}

interface SocksFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface SocksFetchResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

function proxyUri(env: SocksEnv): string {
  const username = env.WEBSHARE_USER?.trim();
  const password = env.WEBSHARE_PASS;
  if (!username || !password) throw new Error("socks: Webshare secrets are not configured");
  const proxyUsername = username.endsWith("-br-rotate") ? username : username + "-br-rotate";
  return `socks5://${encodeURIComponent(proxyUsername)}:${encodeURIComponent(password)}@${SOCKS_HOST}:${SOCKS_PORT}`;
}

export async function socksFetch(env: SocksEnv, target: string, init: SocksFetchInit = {}): Promise<SocksFetchResponse> {
  const url = new URL(target);
  if (url.protocol !== "https:" || (url.port && url.port !== "443")) throw new Error("socks: only HTTPS on port 443 is allowed");
  if (url.hostname !== "comunicaapi.pje.jus.br") throw new Error("socks: destination is not authorized");
  const { socksFetch: proxyFetch } = await import("cf-fetch-socks");
  const response = await proxyFetch(target, {
    proxy: proxyUri(env),
    method: init.method ?? "GET",
    headers: { Accept: "application/json", "Accept-Encoding": "identity", ...(init.headers ?? {}) },
    body: init.body,
    redirect: "manual",
  });
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers.entries()),
    body: await response.text(),
  };
}
