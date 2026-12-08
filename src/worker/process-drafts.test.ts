import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { deleteProcessDraft, getProcessDraft, saveProcessDraft } from "./process-drafts";
import type { AppEnv, SessionUser } from "./types";

function buildEnv(sqlite: DatabaseSync): AppEnv {
  const prepare = (query: string) => ({
    all: async () => ({ results: sqlite.prepare(query).all() }),
    bind: (...values: unknown[]) => ({
      query, values,
      first: async () => sqlite.prepare(query).get(...values as []),
      all: async () => ({ results: sqlite.prepare(query).all(...values as []) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }),
    }),
  });
  return { DB: { prepare, batch: async () => undefined }, CHAT_ROOMS: { getByName: () => ({ broadcast: async () => undefined }) } } as unknown as AppEnv;
}

function loadSchema(sqlite: DatabaseSync): void {
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0001_initial.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0054_process_drafts.sql"), "utf8"));
}

function user(id: string): SessionUser {
  return { id, name: id, email: `${id}@example.test`, role: "attendant", avatarUrl: null, professionalRole: null, isOwner: false, permissions: { chat: false, leads: false, clients: true, publications: false, settings: false, agenda: false, tasks: false, processes: false, legal: false, accessory: false, drive: false, contracts: false, controladoria: false, agents: false } };
}

async function readDraft(response: Response): Promise<{ draft: { id: string; payload: Record<string, unknown>; updatedAt: string } | null }> {
  return await response.json() as { draft: { id: string; payload: Record<string, unknown>; updatedAt: string } | null };
}

describe("rascunhos de cadastro de processos", () => {
  it("persiste, isola por usuário e permite descartar o rascunho", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)").run("user-1", "Usuário 1", "user-1@example.test", "hash", "salt");
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)").run("user-2", "Usuário 2", "user-2@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      const first = user("user-1");
      const second = user("user-2");

      expect((await readDraft(await getProcessDraft(env, first))).draft).toBeNull();
      const saved = await saveProcessDraft(new Request("https://example.test/api/processes/draft", {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ payload: { title: "Agravo em rascunho", notes: "Continuar depois" } }),
      }), env, first);
      expect(saved.status).toBe(200);
      expect((await readDraft(await getProcessDraft(env, first))).draft?.payload).toMatchObject({ title: "Agravo em rascunho", notes: "Continuar depois" });
      expect((await readDraft(await getProcessDraft(env, second))).draft).toBeNull();

      await deleteProcessDraft(env, first);
      expect((await readDraft(await getProcessDraft(env, first))).draft).toBeNull();
    } finally { sqlite.close(); }
  });

  it("rejeita payload excessivo", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES (?, ?, ?, ?, ?)").run("user-1", "Usuário 1", "user-1@example.test", "hash", "salt");
      const env = buildEnv(sqlite);
      await expect(saveProcessDraft(new Request("https://example.test/api/processes/draft", {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ payload: { notes: "x".repeat(210_000) } }),
      }), env, user("user-1"))).rejects.toThrow("limite permitido");
    } finally { sqlite.close(); }
  });
});
