import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { getPublication } from "./publications";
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
  return { DB: { prepare } } as unknown as AppEnv;
}

function loadSchema(sqlite: DatabaseSync): void {
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0114_publication_found_by.sql", "0026_process_management.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
}

describe("GET /api/publications/:id — advogados vinculados não quebram o campo 'lawyers' (texto simples)", () => {
  it("mantém publication.lawyers como lista de nomes, e expõe os detalhes do advogado sob lawyerDetails", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier) VALUES ('lawyer-1', 'Cellyne Karrer', '1234', 'AM', 'am-1234')").run();
      sqlite.prepare("INSERT INTO judicial_publications (id, content_hash, original_text, processing_status) VALUES ('pub-1', 'hash-1', 'Texto da publicação.', 'needs_review')").run();
      sqlite.prepare("INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES ('pub-1', 'lawyer-1', 'recipient')").run();

      const env = buildEnv(sqlite);
      const user = { id: "user-1", role: "admin" } as SessionUser;
      const response = await getPublication(env, user, "pub-1");
      expect(response.status).toBe(200);
      const result = await response.json() as { publication: { lawyers: string[]; lawyerDetails: Array<{ fullName: string }> } };

      expect(result.publication.lawyers).toEqual(["Cellyne Karrer"]);
      expect(result.publication.lawyers.join(", ")).toBe("Cellyne Karrer");
      expect(result.publication.lawyerDetails).toEqual([expect.objectContaining({ fullName: "Cellyne Karrer", oabNumber: "1234", oabState: "AM" })]);
    } finally { sqlite.close(); }
  });
});
