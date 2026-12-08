import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { callOfficeTool } from "./mcp-office-tools";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }) });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  return { sqlite, env };
}

const admin = { id: "u1", name: "Adm", role: "admin", isOwner: true, permissions: {} } as unknown as SessionUser;
const nobody = { id: "u2", name: "Sem acesso", role: "attendant", permissions: {} } as unknown as SessionUser;

describe("consultas do escritório para o Claude", () => {
  it("as quatro consultas rodam no esquema real e respeitam a permissão", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES ('c1', '5592990000001', 'José da Silva')").run();
    sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES ('v1', 'c1')").run();
    sqlite.prepare("INSERT INTO tasks (id, title, status, priority, due_at) VALUES ('t1', 'Ligar para o cliente', 'todo', 'high', '2020-01-01T12:00:00Z')").run();
    sqlite.prepare("INSERT INTO legal_referrals (id, conversation_id, contact_id, status) VALUES ('r1', 'v1', 'c1', 'pending')").run();

    expect(await callOfficeTool(env, admin, "tarefas_equipe", { situacao: "atrasadas" })).toMatchObject({ total: 1, por_responsavel: { "Sem responsável": 1 } });
    expect(await callOfficeTool(env, admin, "processos_parados", {})).toMatchObject({ total: 0 });
    expect(await callOfficeTool(env, admin, "fases_clientes", { busca: "jose silva" })).toMatchObject({ total_encontrado: 1 });
    expect(await callOfficeTool(env, admin, "juridico_encaminhamentos", {})).toMatchObject({ total: 1, clientes: [{ nome: "José da Silva", situacao: "aguardando protocolo", falta_no_cadastro: ["CPF", "e-mail", "cidade", "banco"] }] });
    for (const tool of ["tarefas_equipe", "processos_parados", "fases_clientes", "juridico_encaminhamentos"]) await expect(callOfficeTool(env, nobody, tool, {}), tool).rejects.toThrow(/não tem acesso/);
  });
});
