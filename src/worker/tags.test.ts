import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { leadStageColors, leadStageOptions } from "../client/types";
import { leadStage, listContacts } from "./repository";
import { LEAD_STATES, LOST_TAG, listConversationTags, stateForStage, updateConversationTag } from "./tags";
import type { AppEnv, SessionUser } from "./types";

type TagsPayload = { tags: Array<{ id: string; selected: boolean }>; history: Array<{ action: string; actorName: string; tagId: string }> };

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('user-1', 'Ana', 'ana@example.test', 'hash', 'salt')").run();
  sqlite.prepare("INSERT INTO contacts (id, phone) VALUES ('contact-1', '5592999999999')").run();
  sqlite.prepare("INSERT INTO conversations (id, contact_id) VALUES ('conversation-1', 'contact-1')").run();
  sqlite.prepare("INSERT INTO conversation_channels (id, conversation_id, contact_id, instance_ref) VALUES ('conversation-1', 'conversation-1', 'contact-1', 'env-default')").run();
  const broadcasts: unknown[] = [];
  const wrap = (query: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(query).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(query).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }),
  });
  const env = {
    DB: { prepare: (query: string) => ({ ...wrap(query, []), bind: (...values: unknown[]) => wrap(query, values) }) },
    CHAT_ROOMS: { getByName: () => ({ broadcast: async (message: unknown) => { broadcasts.push(message); } }) },
  } as unknown as AppEnv;
  const patch = (tagId: string, active: boolean) => new Request("https://crm.test/api/conversations/conversation-1/tags", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ tagId, active }) });
  return { sqlite, env, patch, broadcasts, user: { id: "user-1" } as SessionUser };
}

describe("etiquetas do lead = estado do lead", () => {
  it("escolher a etiqueta troca a etapa do lead (e só uma fica ativa); o histórico vem da auditoria", async () => {
    const { sqlite, env, patch, user } = setup();
    let data = await (await listConversationTags(env, "conversation-1")).json() as TagsPayload;
    expect(data.tags.filter((tag) => tag.selected).map((tag) => tag.id)).toEqual(["new_contact"]);

    await updateConversationTag(patch("awaiting_contract", true), env, user, "conversation-1");
    expect(sqlite.prepare("SELECT stage FROM conversation_channels WHERE id = 'conversation-1'").get()).toEqual({ stage: "awaiting_contract" });
    // o cartão do cliente lê a mesma etapa
    const contacts = await (await listContacts(env)).json() as { contacts: Array<{ id: string; leadStage: string }> };
    expect(contacts.contacts.find((item) => item.id === "contact-1")?.leadStage).toBe("awaiting_contract");

    await updateConversationTag(patch("contract_sent", true), env, user, "conversation-1");
    await updateConversationTag(patch("contract_sent", true), env, user, "conversation-1"); // repetir não duplica o evento
    data = await (await listConversationTags(env, "conversation-1")).json() as TagsPayload;
    expect(data.tags.filter((tag) => tag.selected).map((tag) => tag.id)).toEqual(["contract_sent"]);
    expect(data.history.map((entry) => entry.tagId)).toEqual(["contract_sent", "awaiting_contract"]);
    expect(data.history[0].actorName).toBe("Ana");

    // desligar a etiqueta atual volta para "Novo contato"; desligar uma que já não é a atual não muda nada
    await updateConversationTag(patch("awaiting_contract", false), env, user, "conversation-1");
    expect(sqlite.prepare("SELECT stage FROM conversation_channels WHERE id = 'conversation-1'").get()).toEqual({ stage: "contract_sent" });
    await updateConversationTag(patch("contract_sent", false), env, user, "conversation-1");
    expect(sqlite.prepare("SELECT stage FROM conversation_channels WHERE id = 'conversation-1'").get()).toEqual({ stage: "Primeiro contato" });
    expect(sqlite.prepare("SELECT COUNT(*) AS total FROM audit_logs WHERE entity_id = 'conversation-1' AND action = 'lead.stage.update'").get()).toEqual({ total: 3 });
  });

  it("etiqueta nova é aceita pela etapa; etiqueta que não existe dá 404; mudar a etapa pelo status também muda a etiqueta", async () => {
    const { sqlite, env, patch, user } = setup();
    await expect(updateConversationTag(patch("nao-existe", true), env, user, "conversation-1")).rejects.toMatchObject({ status: 404 });
    for (const state of LEAD_STATES.filter((item) => item.id !== "new_contact")) expect(() => leadStage(state.stage)).not.toThrow();
    sqlite.prepare("UPDATE conversation_channels SET stage = 'contract_signed' WHERE id = 'conversation-1'").run();
    const data = await (await listConversationTags(env, "conversation-1")).json() as TagsPayload;
    expect(data.tags.find((tag) => tag.selected)?.id).toBe("contract_signed");
  });

  it("Lead perdido: aparece como etiqueta selecionada, não pode ser marcado sem motivo pela etiqueta e o histórico mostra quem marcou", async () => {
    const { sqlite, env, patch, user } = setup();
    await expect(updateConversationTag(patch("lost", true), env, user, "conversation-1")).rejects.toMatchObject({ status: 422 });
    sqlite.prepare("UPDATE conversation_channels SET lost_at = '2026-11-30T12:00:00Z', lost_reason_code = 'no_reply', lost_reason_text = 'sumiu' WHERE id = 'conversation-1'").run();
    sqlite.prepare("INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, metadata_json) VALUES ('a1', 'user-1', 'lead.lost', 'conversation', 'conversation-1', '{\"reasonCode\":\"no_reply\"}')").run();
    const data = await (await listConversationTags(env, "conversation-1")).json() as TagsPayload;
    expect(data.tags.filter((tag) => tag.selected).map((tag) => tag.id)).toEqual(["lost"]);
    expect(data.tags.at(-1)).toMatchObject({ id: "lost", name: "Lead perdido" });
    expect(data.history[0]).toMatchObject({ tagId: "lost", actorName: "Ana" });
  });

  it("servidor e cliente usam as mesmas etapas, nomes e cores", () => {
    const fromClient = [{ id: "new_contact", label: "Novo contato" }, ...leadStageOptions.map((option) => ({ id: option.value, label: option.label }))];
    expect(LOST_TAG.id).toBe("lost"); // "Lead perdido" não é etapa: vem do estado de perda
    expect([...LEAD_STATES.map((state) => state.id)].sort()).toEqual(fromClient.map((item) => item.id).sort());
    for (const state of LEAD_STATES) {
      expect(fromClient.find((item) => item.id === state.id)?.label).toBe(state.name);
      expect(leadStageColors[state.id as keyof typeof leadStageColors]).toBe(state.color);
    }
    expect(stateForStage("qualquer coisa").id).toBe("new_contact");
    expect(stateForStage("contract_signed").color).toBe("#3e8f4f"); // verde
  });
});
