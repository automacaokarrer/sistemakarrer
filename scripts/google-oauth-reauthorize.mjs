import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";

const workerName = "karrer-atendimento";
const callbackPort = 60912;
const scopes = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
];

function readEnvValue(source, key) {
  const line = source.split(/\r?\n/).find((item) => item.startsWith(`${key}=`));
  if (!line) return "";
  const value = line.slice(key.length + 1).trim();
  return value.replace(/^(["'])(.*)\1$/, "$2");
}

async function exchangeCode({ code, clientId, clientSecret, redirectUri }) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  const payload = await response.json();
  if (!response.ok || !payload.refresh_token) {
    throw new Error(`Google não devolveu um refresh token (${response.status}).`);
  }
  return payload.refresh_token;
}

function updateCloudflareSecret(refreshToken) {
  return new Promise((resolve, reject) => {
    const isWindows = process.platform === "win32";
    const command = isWindows ? "cmd.exe" : "npx";
    const args = isWindows
      ? ["/d", "/s", "/c", `npx.cmd wrangler secret put GOOGLE_OAUTH_REFRESH_TOKEN --name ${workerName}`]
      : ["wrangler", "secret", "put", "GOOGLE_OAUTH_REFRESH_TOKEN", "--name", workerName];
    const child = spawn(command, args, {
      cwd: process.cwd(),
      stdio: ["pipe", "inherit", "inherit"],
      windowsHide: true,
    });
    child.on("error", reject);
    child.on("close", (code) => code === 0 ? resolve() : reject(new Error(`Wrangler encerrou com código ${code}.`)));
    child.stdin.end(`${refreshToken}\n`);
  });
}

function openBrowser(url) {
  if (process.platform !== "win32") return;
  const child = spawn("explorer.exe", [url], {
    stdio: "ignore",
    windowsHide: true,
    detached: true,
  });
  child.unref();
}

const envSource = await readFile(new URL("../.env", import.meta.url), "utf8").catch(() => "");
let clientId = readEnvValue(envSource, "GOOGLE_OAUTH_CLIENT_ID");
let clientSecret = readEnvValue(envSource, "GOOGLE_OAUTH_CLIENT_SECRET");
if (!clientId || !clientSecret) {
  const clientJson = await readFile(new URL("../oauth-client.json", import.meta.url), "utf8").catch(() => "");
  if (clientJson) {
    const parsed = JSON.parse(clientJson);
    const configuration = parsed.installed ?? parsed.web ?? parsed;
    clientId = configuration.client_id ?? "";
    clientSecret = configuration.client_secret ?? "";
  }
}
if (!clientId || !clientSecret) {
  throw new Error("Não encontrei as credenciais locais. Salve o JSON do cliente OAuth como oauth-client.json.");
}

const state = randomBytes(24).toString("hex");
const server = createServer(async (request, response) => {
  const requestUrl = new URL(request.url ?? "/", "http://localhost");
  if (requestUrl.pathname !== "/oauth2callback") {
    response.writeHead(404).end("Não encontrado");
    return;
  }

  try {
    if (requestUrl.searchParams.get("state") !== state) throw new Error("Resposta OAuth inválida.");
    const error = requestUrl.searchParams.get("error");
    if (error) throw new Error(`Autorização cancelada: ${error}.`);
    const code = requestUrl.searchParams.get("code");
    if (!code) throw new Error("Código OAuth ausente.");

    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Porta local indisponível.");
    const redirectUri = `http://localhost:${address.port}/oauth2callback`;
    const refreshToken = await exchangeCode({ code, clientId, clientSecret, redirectUri });
    await updateCloudflareSecret(refreshToken);

    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<h2>Google autorizado.</h2><p>Você pode fechar esta aba e voltar ao CRM.</p>");
    console.log("Autorização concluída e refresh token atualizado no Worker.");
  } catch (error) {
    response.writeHead(500, { "Content-Type": "text/html; charset=utf-8" }).end("<h2>Falha na autorização.</h2><p>Volte ao terminal para ver a orientação.</p>");
    console.error(error instanceof Error ? error.message : "Falha desconhecida na autorização.");
  } finally {
    setTimeout(() => server.close(() => process.exit(0)), 250);
  }
});

server.listen(callbackPort, "localhost", () => {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Não foi possível iniciar o callback local.");
  const redirectUri = `http://localhost:${address.port}/oauth2callback`;
  const authorizationUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorizationUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    scope: scopes.join(" "),
    state,
  }).toString();

  console.log("Abra este endereço no navegador conectado a karrer6310@gmail.com:");
  console.log(authorizationUrl.toString());
  console.log("Depois de aceitar, aguarde a confirmação desta janela. Não envie o endereço nem o token pelo chat.");
  openBrowser(authorizationUrl.toString());
});
