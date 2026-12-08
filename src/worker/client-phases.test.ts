import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { commercialNumbers, loadClientPhases } from "./client-phases";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }) });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  const lead = (n: number, ref: string, stage: string) => {
    sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES (?, ?, ?)").run("ct" + n, "559290000000" + n, "Cliente " + n);
    sqlite.prepare("INSERT INTO conversations (id, contact_id, created_at) VALUES (?, ?, '2026-11-10T14:00:00Z')").run("cv" + n, "ct" + n);
    sqlite.prepare("DELETE FROM conversation_channels WHERE conversation_id = ?").run("cv" + n);
    sqlite.prepare("INSERT INTO conversation_channels (id, conversation_id, contact_id, instance_ref, stage) VALUES (?, ?, ?, ?, ?)").run("ch" + n, "cv" + n, "ct" + n, ref, stage);
  };
  return { sqlite, env, lead };
}

const admin = { id: "u1", role: "admin", isOwner: true, permissions: {} } as unknown as SessionUser;

describe("fases dos clientes e números comerciais", () => {
  it("separa tráfego e Karrer, soma a quantidade de contratos e marca perdidos", async () => {
    const { sqlite, env, lead } = setup();
    lead(1, "env-default", "contract_signed");
    lead(2, "env-default", "not_viable");
    lead(3, "outro-numero", "Primeiro contato");
    sqlite.prepare("INSERT INTO contract_events (id, kind, quantity, channel_id, conversation_id, contact_id, instance_ref, created_at, occurred_on, source) VALUES ('e1', 'signed', 3, 'ch1', 'cv1', 'ct1', 'env-default', '2026-11-12T14:00:00Z', '2026-11-12', 'chat')").run();

    const clients = await loadClientPhases(env);
    const byName = new Map(clients.map((client) => [client.name, client]));
    expect(byName.get("Cliente 1")).toMatchObject({ phase: "contract_signed", origin: "traffic", contracts: 3, lost: false });
    expect(byName.get("Cliente 2")).toMatchObject({ lost: true });
    expect(byName.get("Cliente 3")).toMatchObject({ phase: "entry", origin: "karrer" });

    const numbers = await commercialNumbers(env, admin, { de: "2026-11-01", ate: "2026-11-30" }) as Record<string, Record<string, unknown>>;
    expect(numbers.trafego).toMatchObject({ leads_novos_no_periodo: 2, leads_novos_que_ja_assinaram: 1, contratos_assinados_no_periodo: 3, clientes_que_assinaram_no_periodo: 1, funil_atual_todos_os_leads: { contrato_assinado: 1, perdido_ou_sem_viabilidade: 1 } });
    expect(numbers.karrer).toMatchObject({ leads_novos_no_periodo: 1, contratos_assinados_no_periodo: 0 });
    await expect(commercialNumbers(env, { role: "attendant", permissions: {} } as unknown as SessionUser, {})).rejects.toThrow(/não tem acesso/);
  });
});
