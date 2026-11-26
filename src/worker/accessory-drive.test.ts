import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { monthFolderName, syncAccessoryFilesToDrive } from "./accessory-drive";
import type { AppEnv } from "./types";

function buildEnv(sqlite: DatabaseSync, media: Record<string, string>): AppEnv {
  const wrap = (query: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(query).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(query).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }),
  });
  return {
    DB: { prepare: (query: string) => ({ ...wrap(query, []), bind: (...values: unknown[]) => wrap(query, values) }) },
    MEDIA: { get: async (key: string) => key in media ? { arrayBuffer: async () => new TextEncoder().encode(media[key]).buffer } : null },
    GOOGLE_OAUTH_CLIENT_ID: "client-id",
    GOOGLE_OAUTH_CLIENT_SECRET: "client-secret",
    GOOGLE_OAUTH_REFRESH_TOKEN: "refresh",
    GOOGLE_DRIVE_FOLDER_ID: "root-folder-0123456789",
  } as unknown as AppEnv;
}

function seed(sqlite: DatabaseSync) {
  for (const migration of ["0001_initial.sql", "0043_google_oauth_tokens.sql", "0056_api_hub.sql", "0061_accessory_intake_foundation.sql", "0062_accessory_companies.sql", "0071_accessory_drive_sync.sql", "0078_accessory_drive_folder.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
  sqlite.exec("PRAGMA foreign_keys = OFF");
  sqlite.prepare("INSERT INTO accessory_companies (id, legal_name, trade_name, cnpj) VALUES ('co-1', 'Assessoria Exemplo Ltda', 'Exemplo Assessoria', '11222333000181')").run();
  sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, contact_id, company_id, status, idempotency_key) VALUES ('sub-1', 'link-1', NULL, 'co-1', 'pending_review', 'k1')").run();
  sqlite.prepare("INSERT INTO accessory_process_cards (id, submission_id, contact_id, company_id, status, title) VALUES ('card-1', 'sub-1', NULL, 'co-1', 'pending_review', 'Cobrança')").run();
  sqlite.prepare("INSERT INTO accessory_extracted_fields (id, card_id, field_key, raw_value, normalized_value) VALUES ('f1', 'card-1', 'parte_nome', 'Maria Souza', 'Maria Souza')").run();
}

function addFile(sqlite: DatabaseSync, id: string, name: string, createdAt: string, linked: boolean) {
  sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, status, created_at) VALUES (?, 'sub-1', ?, ?, 'application/pdf', 5, 'stored', ?)").run(id, `k/${id}`, name, createdAt);
  if (linked) sqlite.prepare("INSERT INTO accessory_card_files (card_id, file_id) VALUES ('card-1', ?)").run(id);
}

function driveMock() {
  const created: Array<{ name: string; parents?: string[] }> = [];
  const uploads: string[] = [];
  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "t" }), { status: 200 });
    if (url.includes("upload/drive/v3/files")) {
      uploads.push(new TextDecoder().decode(init!.body as Uint8Array));
      return new Response(JSON.stringify({ id: `drive-file-${uploads.length}`, name: "x", webViewLink: "https://drive.example/x" }), { status: 200 });
    }
    if (url.includes("/drive/v3/files") && init?.method === "POST") {
      const body = JSON.parse(String(init.body)) as { name: string; parents?: string[] };
      created.push(body);
      return new Response(JSON.stringify({ id: `folder-${String(created.length).padStart(12, "0")}` }), { status: 200 });
    }
    if (url.includes("/drive/v3/files")) return new Response(JSON.stringify({ files: [] }), { status: 200 });
    throw new Error(`fetch não esperado: ${url}`);
  });
  return { created, uploads, fetchMock };
}

afterEach(() => vi.unstubAllGlobals());

describe("arquivamento da Assessoria no Drive", () => {
  it("nomeia o mês no fuso de Manaus", () => {
    expect(monthFolderName("2026-11-19T14:00:00.000Z")).toBe("2026-11 - Novembro");
    expect(monthFolderName("2026-12-01T02:00:00.000Z")).toBe("2026-11 - Novembro");
  });

  it("cria Assessoria / mês / cliente, envia o arquivo e reaproveita as pastas", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      seed(sqlite);
      addFile(sqlite, "file-1", "guia.pdf", "2026-11-19T14:00:00.000Z", true);
      addFile(sqlite, "file-2", "boleto.pdf", "2026-11-19T14:05:00.000Z", true);
      const { created, uploads, fetchMock } = driveMock();
      vi.stubGlobal("fetch", fetchMock);
      const env = buildEnv(sqlite, { "k/file-1": "pdf-1", "k/file-2": "pdf-2" });

      const result = await syncAccessoryFilesToDrive(env, "sub-1");
      expect(result).toEqual({ synced: 2, failed: 0, skipped: 0 });
      expect(created.map((folder) => folder.name)).toEqual(["Exemplo Assessoria", "2026-11 - Novembro", "Maria Souza"]);
      expect(created[0].parents).toEqual(["root-folder-0123456789"]);
      expect(created[1].parents).toEqual(["folder-000000000001"]);
      expect(created[2].parents).toEqual(["folder-000000000002"]);
      expect(uploads).toHaveLength(2);
      expect(uploads[0]).toContain('"parents":["folder-000000000003"]');
      expect(uploads[1]).toContain('"parents":["folder-000000000003"]');
      const rows = sqlite.prepare("SELECT drive_sync_status AS s, drive_file_id AS d FROM accessory_submission_files ORDER BY id").all();
      expect(rows).toEqual([{ s: "synced", d: "drive-file-1" }, { s: "synced", d: "drive-file-2" }]);

      expect(await syncAccessoryFilesToDrive(env, "sub-1")).toEqual({ synced: 0, failed: 0, skipped: 0 });
      expect(uploads).toHaveLength(2);
    } finally { sqlite.close(); }
  });

  it("espera a extração de arquivo recém-enviado e usa 'Sem identificação' depois do prazo", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      seed(sqlite);
      addFile(sqlite, "file-new", "novo.pdf", new Date().toISOString(), false);
      addFile(sqlite, "file-old", "antigo.pdf", "2026-11-01T14:00:00.000Z", false);
      const { created, uploads, fetchMock } = driveMock();
      vi.stubGlobal("fetch", fetchMock);
      const env = buildEnv(sqlite, { "k/file-new": "a", "k/file-old": "b" });
      const result = await syncAccessoryFilesToDrive(env);
      expect(result).toEqual({ synced: 1, failed: 0, skipped: 1 });
      expect(created.map((folder) => folder.name)).toContain("Sem identificação");
      expect(uploads).toHaveLength(1);
    } finally { sqlite.close(); }
  });

  it("marca como falha e tenta de novo na próxima execução", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      seed(sqlite);
      addFile(sqlite, "file-1", "guia.pdf", "2026-11-19T14:00:00.000Z", true);
      let fail = true;
      const { fetchMock } = driveMock();
      vi.stubGlobal("fetch", vi.fn(async (input: string | URL, init?: RequestInit) => {
        if (fail && String(input).includes("upload/drive/v3/files")) return new Response("{}", { status: 500 });
        return fetchMock(input, init);
      }));
      const env = buildEnv(sqlite, { "k/file-1": "pdf" });
      expect(await syncAccessoryFilesToDrive(env, "sub-1")).toMatchObject({ synced: 0, failed: 1 });
      expect(sqlite.prepare("SELECT drive_sync_status AS s FROM accessory_submission_files").get()).toEqual({ s: "failed" });
      fail = false;
      expect(await syncAccessoryFilesToDrive(env, "sub-1")).toMatchObject({ synced: 1, failed: 0 });
    } finally { sqlite.close(); }
  });
});

describe("pasta do cliente no Drive", () => {
  it("move o arquivo de 'Sem identificação' para a pasta com o nome do cliente e é idempotente", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      seed(sqlite);
      sqlite.prepare("DELETE FROM accessory_extracted_fields").run(); // IA não leu: sem nome do cliente
      addFile(sqlite, "file-1", "scan.pdf", "2026-11-26T16:00:00.000Z", true);
      const created: Array<{ name: string; parents?: string[] }> = [];
      const patches: string[] = [];
      let currentParents = ["unset"];
      const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("oauth2.googleapis.com/token")) return new Response(JSON.stringify({ access_token: "t" }), { status: 200 });
        if (url.includes("upload/drive/v3/files")) return new Response(JSON.stringify({ id: "drive-file-1", webViewLink: "https://drive.example/x" }), { status: 200 });
        if (url.includes("/drive/v3/files/drive-file-1") && init?.method === "PATCH") {
          const params = new URL(url).searchParams;
          patches.push(`${params.get("addParents")}|${params.get("removeParents")}`);
          currentParents = [params.get("addParents") ?? ""];
          return new Response(JSON.stringify({ id: "drive-file-1" }), { status: 200 });
        }
        if (url.includes("/drive/v3/files/drive-file-1")) return new Response(JSON.stringify({ parents: currentParents }), { status: 200 });
        if (url.includes("/drive/v3/files") && init?.method === "POST") {
          const body = JSON.parse(String(init.body)) as { name: string; parents?: string[] };
          created.push(body);
          return new Response(JSON.stringify({ id: `folder-${String(created.length).padStart(12, "0")}` }), { status: 200 });
        }
        if (url.includes("/drive/v3/files")) return new Response(JSON.stringify({ files: [] }), { status: 200 });
        throw new Error(`fetch não esperado: ${url}`);
      });
      vi.stubGlobal("fetch", fetchMock);
      const env = buildEnv(sqlite, { "k/file-1": "pdf" });
      sqlite.prepare("UPDATE accessory_submission_files SET created_at = ? WHERE id = 'file-1'").run("2026-11-26T10:00:00.000Z"); // passou a espera de extração
      await syncAccessoryFilesToDrive(env, "sub-1");
      const stored = sqlite.prepare("SELECT drive_file_id AS id, drive_folder_id AS folder FROM accessory_submission_files WHERE id = 'file-1'").get() as { id: string; folder: string };
      expect(stored.id).toBe("drive-file-1");
      expect(created.map((item) => item.name)).toEqual(["Exemplo Assessoria", "2026-11 - Novembro", "Sem identificação"]);
      currentParents = [stored.folder];

      const { organizeCardFilesInDrive } = await import("./accessory-drive");
      const result = await organizeCardFilesInDrive(env, "card-1", "Rafaela Brilhante da Cunha");
      expect(result).toMatchObject({ moved: 1, clientFolder: "Rafaela Brilhante da Cunha" });
      expect(created.at(-1)).toMatchObject({ name: "Rafaela Brilhante da Cunha" });
      expect(patches).toEqual([`${result.folderId}|${stored.folder}`]);
      expect((sqlite.prepare("SELECT drive_folder_id AS folder FROM accessory_submission_files WHERE id = 'file-1'").get() as { folder: string }).folder).toBe(result.folderId);

      // Repetir não cria pasta nem move de novo.
      const createdBefore = created.length;
      await organizeCardFilesInDrive(env, "card-1", "Rafaela Brilhante da Cunha");
      expect(created.length).toBe(createdBefore);
      expect(patches).toHaveLength(1);
      await expect(organizeCardFilesInDrive(env, "card-1", "   ")).rejects.toThrow(/nome do cliente/);
    } finally { sqlite.close(); }
  });
});
