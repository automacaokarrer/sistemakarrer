import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { contractClientReport, contractsReport, recordContractEvent, updateContractEvent, type ClientContractReport } from "./contracts";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) }, CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) } } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u1', 'Ana', 'ana@k.test', 'h', 's')").run();
  sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES ('ct-1', '5592911946544', 'ELISANGELA MARINHO')").run();
  sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES ('cv-1', 'ct-1')").run();
  sqlite.prepare("INSERT INTO conversation_channels (id, conversation_id, contact_id, instance_ref, stage) VALUES ('ch-1', 'cv-1', 'ct-1', 'env-default', 'contract_signed')").run();
  return { sqlite, env, user: { id: "u1", name: "Ana" } as SessionUser, channel: { channelId: "ch-1", conversationId: "cv-1", contactId: "ct-1", instanceRef: "env-default" } };
}
const patch = (quantity: unknown) => new Request("https://crm.test/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ quantity }) });

describe("página Contratos: editar quantidade, todo o período e relatório do cliente", () => {
  it("edita a quantidade de um contrato já registrado; recusa valor inválido e id que não existe", async () => {
    const { sqlite, env, user, channel } = setup();
    await recordContractEvent(env, user, channel, "signed", 1);
    const id = (sqlite.prepare("SELECT id FROM contract_events").get() as { id: string }).id;
    expect((await (await updateContractEvent(patch(3), env, user, id)).json() as { quantity: number }).quantity).toBe(3);
    expect(sqlite.prepare("SELECT quantity, updated_by AS by FROM contract_events WHERE id = ?").get(id)).toEqual({ quantity: 3, by: "u1" });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action = 'contract.quantity.update'").get()).toEqual({ n: 1 });
    await expect(updateContractEvent(patch(0), env, user, id)).rejects.toMatchObject({ status: 422 });
    await expect(updateContractEvent(patch("abc"), env, user, id)).rejects.toMatchObject({ status: 422 });
    await expect(updateContractEvent(patch(2), env, user, "nao-existe")).rejects.toMatchObject({ status: 404 });
  });

  it("'Todo o período' começa no primeiro contrato e lista todos os assinados", async () => {
    const { sqlite, env, user, channel } = setup();
    await recordContractEvent(env, user, channel, "signed", 2);
    sqlite.prepare("UPDATE contract_events SET occurred_on = '2025-03-10', created_at = '2025-03-10T15:00:00Z'").run();
    const body = await (await contractsReport(env, new URL("https://crm.test/api/contracts/report?all=1"))).json() as { range: { from: string }; cards: { signedPeriod: number }; daily: unknown[]; signed: Array<{ contactId: string; quantity: number }> };
    expect(body.range.from).toBe("2025-03-10");
    expect(body.cards.signedPeriod).toBe(2);
    expect(body.daily.length).toBeLessThanOrEqual(400);
    expect(body.signed[0]).toMatchObject({ contactId: "ct-1", quantity: 2 });
  });

  it("relatório do cliente: contratos, encaminhamento ao Jurídico e processos já cadastrados", async () => {
    const { sqlite, env, user, channel } = setup();
    await recordContractEvent(env, user, channel, "sent", 3);
    await recordContractEvent(env, user, channel, "signed", 2);
    sqlite.prepare("INSERT INTO legal_referrals (id, conversation_id, contact_id, status, created_by, created_at, updated_at) VALUES ('r1', 'cv-1', 'ct-1', 'filed', 'u1', '2026-11-20T12:00:00Z', '2026-11-25T12:00:00Z')").run();
    sqlite.prepare("UPDATE legal_referrals SET filed_on = '2026-11-25' WHERE id = 'r1'").run();
    sqlite.prepare("INSERT INTO legal_processes (id, internal_code, cnj_number, title, phase, situation, court, comarca, status) VALUES ('p1', 'KRR-2026-0001', '0001234-56.2026.8.04.0001', 'Marinho x Banco X', 'Conhecimento', 'Aguardando citação', 'TJAM', 'Manaus', 'active')").run();
    sqlite.prepare("INSERT INTO process_parties (id, process_id, contact_id, role, name) VALUES ('pp1', 'p1', 'ct-1', 'client', 'ELISANGELA MARINHO')").run();
    sqlite.prepare("INSERT INTO process_timeline (id, process_id, title, happened_at) VALUES ('t1', 'p1', 'Petição inicial protocolada', '2026-11-25T14:00:00Z')").run();
    const report = await (await contractClientReport(env, "ct-1")).json() as ClientContractReport;
    expect(report.contact).toMatchObject({ name: "ELISANGELA MARINHO" });
    expect(report.contracts).toMatchObject({ sent: 3, signed: 2, status: "partial" });
    expect(report.referral).toEqual({ status: "filed", sentOn: "2026-11-20", filedOn: "2026-11-25" });
    expect(report.processes).toHaveLength(1);
    expect(report.processes[0]).toMatchObject({ internalCode: "KRR-2026-0001", situation: "Aguardando citação", lastMovementOn: "2026-11-25", lastMovementTitle: "Petição inicial protocolada", comarca: "Manaus" });
    await expect(contractClientReport(env, "nao-existe")).rejects.toMatchObject({ status: 404 });
  });
});
