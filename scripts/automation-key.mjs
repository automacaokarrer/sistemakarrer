// npm run automation:key — gera a chave de automação DESTA máquina para o envio ao GitHub.
// A chave fica só em .karrer-automation.local (fora do git); no banco de produção vai apenas o hash SHA-256.
// Nada aqui imprime a chave. Para trocar: revogue a antiga no API Hub (Secrets → GitHub) e rode de novo.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const KEY_FILE = new URL("../.karrer-automation.local", import.meta.url);
const label = process.argv.slice(2).join(" ").trim() || "Computador do responsável (pasta SISTEMA KARRER)";
if (/'/.test(label)) { console.error("Use um nome sem apóstrofo."); process.exit(1); }

const existing = await readFile(KEY_FILE, "utf8").catch(() => "");
if (/^KARRER_GIT_SYNC_KEY=/m.test(existing) && !process.argv.includes("--rotate")) {
  console.log("Esta máquina já tem chave em .karrer-automation.local. Para trocar, revogue a antiga no API Hub e rode com --rotate.");
  process.exit(0);
}

const key = randomBytes(48).toString("base64url");
const hash = createHash("sha256").update(key).digest("hex");
const id = randomUUID();
const sql = `INSERT INTO automation_keys (id, purpose, label, key_hash) VALUES ('${id}', 'git-push', '${label}', '${hash}')`;
// SQL por arquivo temporário (no Windows o shell quebra o --command com espaços e parênteses). Só tem o hash, nunca a chave.
const sqlFile = join(tmpdir(), `karrer-automation-key-${id}.sql`);
await writeFile(sqlFile, `${sql};\n`);
try {
  execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["wrangler", "d1", "execute", "karrer-atendimento-db", "--remote", `--file=${sqlFile}`, "--yes"], { stdio: ["ignore", "ignore", "inherit"], shell: process.platform === "win32" });
} finally {
  await unlink(sqlFile).catch(() => undefined);
}
await writeFile(KEY_FILE, `# Chave de automação desta máquina (envio ao GitHub). Não versionar, não compartilhar.\nKARRER_GIT_SYNC_KEY=${key}\n`, { mode: 0o600 });
console.log(`Chave criada e registrada (id ${id}). Guardada só em .karrer-automation.local; no banco ficou apenas o hash.`);
