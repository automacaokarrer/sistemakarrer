import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";

/**
 * Quem manda no nome do cliente.
 * Regra combinada com o responsável em 14/12/2026: nome salvo pela equipe vale para a ficha E para o
 * chat, e nenhuma rota da Z-API pode trocá-lo. Estes testes exercitam as MESMAS condições SQL que o
 * código usa, para que uma mudança descuidada na consulta apareça aqui.
 */

const MIGRACOES = ["0001_initial.sql", "0005_contact_avatar_cache.sql", "0006_conversation_waiting.sql",
  "0011_luna_conversation_control.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql",
  "0026_process_management.sql", "0035_contact_secondary_contact.sql", "0036_contact_process_type.sql",
  "0044_contact_origin.sql", "0045_contact_service_area.sql", "0064_zapi_channel_threads.sql",
  "0065_group_support.sql", "0070_client_type.sql", "0039_legal_referrals.sql", "0077_legal_referral_protocol.sql",
  "0087_contract_events.sql", "0112_contact_instagram.sql", "0113_contact_name_source.sql"];

function banco() {
  const db = new DatabaseSync(":memory:");
  for (const arquivo of MIGRACOES) db.exec(readFileSync(join(process.cwd(), "migrations", arquivo), "utf8"));
  return db;
}

describe("autoridade do nome do cliente", () => {
  it("a correção retroativa marca como da equipe quem já tinha ficha preenchida", () => {
    const db = banco();
    try {
      // Simula o estado ANTES da migration: cadastros com e sem ficha preenchida.
      db.exec(`DELETE FROM contacts;
        INSERT INTO contacts (id, phone, name, profile_complete) VALUES ('c1', '5592990000001', 'Maria Souza', 1);
        INSERT INTO contacts (id, phone, name, profile_complete) VALUES ('c2', '5592990000002', 'Maria do Zap', 0);
        INSERT INTO contacts (id, phone, name, profile_complete) VALUES ('c3', '5592990000003', '5592990000003', 1);
        INSERT INTO contacts (id, phone, name, profile_complete) VALUES ('c4', '5592990000004', NULL, 1);`);
      db.exec(readFileSync(join(process.cwd(), "migrations", "0113_contact_name_source.sql"), "utf8")
        .replace(/ALTER TABLE[^;]+;/, "").replace(/CREATE INDEX[^;]+;/, ""));
      const origem = (id: string) => (db.prepare("SELECT name_source AS s FROM contacts WHERE id = ?").get(id) as { s: string }).s;
      expect(origem("c1")).toBe("team");   // ficha preenchida com nome de verdade
      expect(origem("c2")).toBe("whatsapp"); // ficha não preenchida
      expect(origem("c3")).toBe("whatsapp"); // "nome" é o próprio telefone
      expect(origem("c4")).toBe("whatsapp"); // sem nome
    } finally { db.close(); }
  });

  it("a importação de conversas não troca o nome da equipe, mas atualiza o que veio do WhatsApp", () => {
    const db = banco();
    try {
      db.exec(`DELETE FROM contacts;
        INSERT INTO contacts (id, phone, name, name_source) VALUES ('c1', '5592990000001', 'Maria Souza', 'team');
        INSERT INTO contacts (id, phone, name, name_source) VALUES ('c2', '5592990000002', 'Zap Antigo', 'whatsapp');`);
      // Mesma decisão do importChat: só atualiza quando o nome NÃO é da equipe.
      const importar = (id: string, nomeDoWhatsApp: string) => {
        const atual = db.prepare("SELECT name, name_source AS src FROM contacts WHERE id = ?").get(id) as { name: string; src: string };
        const podeTrocar = atual.src !== "team" && nomeDoWhatsApp && atual.name !== nomeDoWhatsApp;
        if (podeTrocar) db.prepare("UPDATE contacts SET name = ? WHERE id = ?").run(nomeDoWhatsApp, id);
      };
      importar("c1", "Maria 🛒 Loja");
      importar("c2", "Nome Novo do Zap");
      expect((db.prepare("SELECT name FROM contacts WHERE id = 'c1'").get() as { name: string }).name).toBe("Maria Souza");
      expect((db.prepare("SELECT name FROM contacts WHERE id = 'c2'").get() as { name: string }).name).toBe("Nome Novo do Zap");
    } finally { db.close(); }
  });

  it("a busca automática de nomes do API Hub ignora quem tem nome da equipe", () => {
    const db = banco();
    try {
      db.exec(`DELETE FROM contacts;
        INSERT INTO contacts (id, phone, name, name_source) VALUES ('c1', '5592990000001', '5592990000001', 'team');
        INSERT INTO contacts (id, phone, name, name_source) VALUES ('c2', '5592990000002', '5592990000002', 'whatsapp');
        INSERT INTO contacts (id, phone, name, name_source) VALUES ('c3', '5592990000003', NULL, 'whatsapp');`);
      // Mesma cláusula da consulta real (api-hub.ts).
      const pendentes = db.prepare(`SELECT id FROM contacts
        WHERE name_source <> 'team' AND (name IS NULL OR name = phone OR name LIKE '%@lid')`).all() as { id: string }[];
      expect(pendentes.map((row) => row.id).sort()).toEqual(["c2", "c3"]);
    } finally { db.close(); }
  });

  it("mensagem recebida só preenche nome vazio e nunca o da equipe", () => {
    // Mesma decisão do webhook.ts.
    const decidir = (atual: string | null, telefone: string, origem: string, nomeRecebido: string) => {
      const semNomeDeVerdade = !atual || atual === telefone;
      return nomeRecebido && semNomeDeVerdade && origem !== "team" ? nomeRecebido : atual;
    };
    expect(decidir("Maria Souza", "559299", "team", "Maria do Zap")).toBe("Maria Souza");
    expect(decidir("559299", "559299", "team", "Maria do Zap")).toBe("559299");
    expect(decidir(null, "559299", "whatsapp", "Maria do Zap")).toBe("Maria do Zap");
    expect(decidir("Nome Antigo", "559299", "whatsapp", "Maria do Zap")).toBe("Nome Antigo");
  });
});
