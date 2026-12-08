// npm run push:github [-- <branch>] — envia o código local para o GitHub usando o GITHUB_TOKEN guardado no API Hub.
// O token é pedido ao sistema com a chave desta máquina (.karrer-automation.local), vai para o git só por variáveis de
// ambiente deste comando (nunca na linha de comando, nunca gravado) e ignora o gerenciador de credenciais do Windows,
// para não misturar com as contas de outros projetos. Nenhuma linha deste script imprime o token.
import { spawn, execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";

const BASE_URL = (process.env.KARRER_BASE_URL || "https://crmkarrer.com.br").replace(/\/$/, "");
const KEY_FILE = new URL("../.karrer-automation.local", import.meta.url);

class Stop extends Error {}
function fail(message) { console.error(`\n[push:github] ${message}\n`); throw new Stop(message); }
// Encerra pelo código de saída: process.exit logo após uma chamada de rede quebra o Node no Windows.
process.on("uncaughtException", (error) => { if (!(error instanceof Stop)) console.error(error); process.exitCode = 1; });

const keyText = await readFile(KEY_FILE, "utf8").catch(() => "");
const key = keyText.match(/^KARRER_GIT_SYNC_KEY=(.+)$/m)?.[1]?.trim();
if (!key) fail("Chave desta máquina não encontrada (.karrer-automation.local). Gere com: npm run automation:key");

const branch = process.argv[2] || execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
if (!branch || branch === "HEAD") fail("Não foi possível descobrir o branch atual. Informe: npm run push:github -- <branch>");

let response;
try {
  response = await fetch(`${BASE_URL}/api/automation/github-token`, { method: "POST", headers: { "X-Automation-Key": key, "content-type": "application/json" } });
} catch { fail(`Sem conexão com ${BASE_URL}.`); }
const payload = await response.json().catch(() => null);
if (!response.ok || !payload?.token) fail(payload?.error || payload?.message || `O sistema recusou o pedido do token (HTTP ${response.status}).`);
const token = String(payload.token);
const repository = String(payload.repository);

const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
const env = {
  ...process.env,
  GIT_TERMINAL_PROMPT: "0",
  GCM_INTERACTIVE: "never",
  // Cabeçalho de autenticação só para o github.com e só neste comando (variáveis de ambiente, não argumentos).
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "http.https://github.com/.extraheader",
  GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
};
const scrub = (text) => text.split(token).join("***").split(basic).join("***");

console.log(`[push:github] Enviando o branch "${branch}" para ${repository} com o token do API Hub…`);
const child = spawn("git", ["-c", "credential.helper=", "push", `https://github.com/${repository}.git`, `${branch}:${branch}`], { env, stdio: ["ignore", "pipe", "pipe"] });
child.stdout.on("data", (chunk) => process.stdout.write(scrub(chunk.toString())));
child.stderr.on("data", (chunk) => process.stderr.write(scrub(chunk.toString())));
child.on("close", (code) => {
  if (code === 0) {
    // Mantém o "origin/<branch>" local em dia sem guardar credencial.
    try { execFileSync("git", ["update-ref", `refs/remotes/origin/${branch}`, branch]); } catch { /* só informativo */ }
    console.log(`[push:github] Pronto: ${branch} enviado para ${repository}.`);
  } else console.error(`[push:github] O git terminou com código ${code}.`);
  process.exitCode = code ?? 1;
});
