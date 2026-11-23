import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { publicationProcessSuggestions, relinkUnlinkedPublications } from "./publications";
import type { AppEnv, SessionUser } from "./types";

function fixture() {
  const db = new DatabaseSync(":memory:");
  for (const name of ["0001_initial.sql", "0002_user_access.sql", "0003_email_confirmation.sql", "0025_judicial_publications.sql"]) db.exec(readFileSync(join(process.cwd(), "migrations", name), "utf8"));
  db.exec(`
    CREATE TABLE tasks (id TEXT PRIMARY KEY, process_id TEXT, updated_at TEXT);
    CREATE TABLE process_parties (id TEXT PRIMARY KEY, process_id TEXT, name TEXT);
    CREATE TABLE process_timeline (id TEXT PRIMARY KEY, process_id TEXT NOT NULL, event_type TEXT NOT NULL, title TEXT NOT NULL, description TEXT, source TEXT NOT NULL, happened_at TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')));
    INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified) VALUES ('admin', 'Admin', 'a@e.test', 'h', 's', 'admin', 1);
    INSERT INTO legal_processes (id, normalized_cnj, cnj_number, title) VALUES ('proc-masked', '0001234-56.2026.8.04.0001', '0001234-56.2026.8.04.0001', 'Ambar Energia x Banco');
    INSERT INTO legal_processes (id, normalized_cnj, cnj_number, title) VALUES ('proc-plain', '00006392120268043200', '0000639-21.2026.8.04.3200', 'Outra causa');
    INSERT INTO process_parties (id, process_id, name) VALUES ('pp1', 'proc-masked', 'Gerdson Barros Lima');
  `);
  const add = (id: string, cnj: string | null, extra: { parties?: string; text?: string } = {}) => db.prepare("INSERT INTO judicial_publications (id, content_hash, cnj_number, tribunal, operational_status, original_text, parties_json) VALUES (?, ?, ?, 'TJAM', 'new', ?, ?)").run(id, id, cnj, extra.text ?? "Texto", extra.parties ?? null);
  const env = { DB: { prepare: (sql: string) => ({ bind: (...values: SQLInputValue[]) => { const st = db.prepare(sql); return { first: async () => st.get(...values) ?? null, all: async () => ({ results: st.all(...values) }), run: async () => st.run(...values) }; } }) } } as unknown as AppEnv;
  return { db, env, add, admin: { id: "admin", role: "admin" } as SessionUser };
}

describe("vínculo automático de intimações a processos cadastrados", () => {
  it("vincula pelo CNJ mesmo quando o cadastro guarda máscara, e deixa sem CNJ conhecido para alerta", async () => {
    const { db, env, add } = fixture();
    add("a", "00012345620268040001");
    add("b", "00006392120268043200");
    add("c", "99999999920268049999");
    add("d", null);
    const result = await relinkUnlinkedPublications(env);
    expect(result).toEqual({ checked: 2, linked: 2 });
    const rows = db.prepare("SELECT id, process_id AS p FROM judicial_publications ORDER BY id").all();
    expect(rows).toEqual([{ id: "a", p: "proc-masked" }, { id: "b", p: "proc-plain" }, { id: "c", p: null }, { id: "d", p: null }]);
  });

  it("não vincula sozinho quando o CNJ está duplicado em dois cadastros", async () => {
    const { db, env, add } = fixture();
    db.prepare("INSERT INTO legal_processes (id, normalized_cnj, cnj_number, title) VALUES ('dup', 'x-dup', '0001234-56.2026.8.04.0001', 'Duplicado')").run();
    add("a", "00012345620268040001");
    expect(await relinkUnlinkedPublications(env)).toEqual({ checked: 1, linked: 0 });
  });

  it("sugere processo pelo nome da parte quando não há CNJ cadastrado", async () => {
    const { env, add, admin } = fixture();
    add("d", null, { parties: JSON.stringify([{ nome: "Gerdson Barros Lima", polo: "A" }]) });
    const response = await publicationProcessSuggestions(env, admin, "d");
    const body = await response.json() as { suggestions: Array<{ id: string }> };
    expect(body.suggestions.map((item) => item.id)).toEqual(["proc-masked"]);
  });
});
