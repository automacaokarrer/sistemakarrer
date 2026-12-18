import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { cleanupAccessoryOrphans, createAccessoryClientLink, createAccessoryCompany, createAccessorySubmission, deleteAccessoryProcessCard, getAccessoryAccess, getAccessoryFile, getAccessoryIntake, getAccessoryProcessCard, listAccessoryCompanies, listAccessoryProcessCards, releaseAccessoryAccess, revokeAccessoryAccess, uploadAccessoryFile, uploadAccessoryPage } from "./accessory";
import type { AppEnv, SessionUser } from "./types";

function buildEnv(sqlite: DatabaseSync): AppEnv {
  const objects = new Map<string, Uint8Array>();
  const prepare = (query: string) => ({
    all: async () => ({ results: sqlite.prepare(query).all() }),
    bind: (...values: unknown[]) => ({
      query, values,
      first: async () => sqlite.prepare(query).get(...values as []),
      all: async () => ({ results: sqlite.prepare(query).all(...values as []) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }),
    }),
  });
  return {
    DB: {
      prepare,
      batch: async (statements: Array<{ query: string; values: unknown[] }>) => {
        sqlite.exec("BEGIN");
        try {
          for (const statement of statements) sqlite.prepare(statement.query).run(...statement.values as []);
          sqlite.exec("COMMIT");
        } catch (error) { sqlite.exec("ROLLBACK"); throw error; }
      },
    },
    MEDIA: {
      put: async (key: string, value: ArrayBuffer | ArrayBufferView) => {
        const bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
        objects.set(key, new Uint8Array(bytes));
      },
      delete: async (key: string) => { objects.delete(key); },
      get: async (key: string) => { const bytes = objects.get(key); return bytes ? { body: bytes, httpEtag: '"e"', writeHttpMetadata: (headers: Headers) => headers.set("Content-Type", "application/pdf") } : null; },
    },
  } as unknown as AppEnv;
}

function loadSchema(sqlite: DatabaseSync): void {
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0001_initial.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0023_calendar_tasks.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0025_judicial_publications.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0026_process_management.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0061_accessory_intake_foundation.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0062_accessory_companies.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0071_accessory_drive_sync.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0078_accessory_drive_folder.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0121_accessory_analysis.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0122_accessory_pages.sql"), "utf8"));
  sqlite.exec(readFileSync(join(process.cwd(), "migrations", "0123_accessory_card_attention.sql"), "utf8"));
}

const admin: SessionUser = {
  id: "admin-1", name: "Administrador", email: "admin@example.test", role: "admin", avatarUrl: null,
  professionalRole: "Administrador", isOwner: false, permissions: { chat: true, leads: true, clients: true, publications: true, settings: true, agenda: true, tasks: true, processes: true, legal: true, accessory: true, drive: true, contracts: true, controladoria: true, agents: true },
};

describe("fundação da Assessoria", () => {
  it("cadastra uma empresa, libera o recebimento para ela e vincula o card empresarial", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES (?, ?, ?, ?, ?, 'admin')")
        .run(admin.id, admin.name, admin.email, "hash", "salt");
      const env = buildEnv(sqlite);
      const companyResponse = await createAccessoryCompany(new Request("https://crm.test/api/accessory/companies", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ legalName: "Empresa Assessoria Ltda.", tradeName: "Assessoria Exemplo", cnpj: "27.865.757/0001-02", phone: "92999990000", email: "contato@assessoria.test", responsibleName: "Pessoa Responsável" }),
      }), env, admin);
      expect(companyResponse.status).toBe(201);
      const company = await companyResponse.json() as { company: { id: string; cnpj: string } };
      expect(company.company.cnpj).toBe("27865757000102");
      expect((await listAccessoryCompanies(env).then((response) => response.json()))).toMatchObject({ companies: [{ id: company.company.id, tradeName: "Assessoria Exemplo", active: true }] });

      const releaseResponse = await releaseAccessoryAccess(new Request("https://crm.test/api/accessory/access", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ companyId: company.company.id }),
      }), env, admin);
      expect(releaseResponse.status).toBe(201);
      expect(await releaseResponse.json()).toMatchObject({ active: true, access: { companyId: company.company.id, companyCnpj: "27865757000102", contactName: "Assessoria Exemplo" } });
      const access = await getAccessoryAccess(env).then((response) => response.json()) as { access: { companyId: string } };
      expect(access.access.companyId).toBe(company.company.id);

      const intake = await getAccessoryIntake(new Request("https://assessoria.test/api/accessory/intake"), env, "");
      expect(intake.status).toBe(200);
      const submissionResponse = await createAccessorySubmission(new Request("https://assessoria.test/api/accessory/intake/submissions", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idempotencyKey: "company-submission-1" }),
      }), env, "");
      expect(submissionResponse.status).toBe(201);
      const submission = await submissionResponse.json() as { submission: { id: string; companyId: string; contactId: string | null; cardId: string } };
      expect(submission.submission).toMatchObject({ companyId: company.company.id, contactId: null });
      expect((sqlite.prepare("SELECT company_id, contact_id FROM accessory_process_cards WHERE id = ?").get(submission.submission.cardId) as { company_id: string; contact_id: string | null })).toMatchObject({ company_id: company.company.id, contact_id: null });
    } finally { sqlite.close(); }
  });

  it("cria link com hash, valida a página pública e registra o envio sem login", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES (?, ?, ?, ?, ?, 'admin')")
        .run(admin.id, admin.name, admin.email, "hash", "salt");
      sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES (?, ?, ?)").run("contact-1", "5592999999999", "Cliente Assessoria");
      const env = buildEnv(sqlite);
      const linkResponse = await createAccessoryClientLink(new Request("https://crm.test/api/accessory/client-links", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ contactId: "contact-1" }),
      }), env, admin);
      expect(linkResponse.status).toBe(201);
      const link = await linkResponse.json() as { linkId: string; token: string; expiresAt: string };
      expect(link.token).toHaveLength(72);
      expect(sqlite.prepare("SELECT token_hash, status FROM accessory_client_links WHERE id = ?").get(link.linkId)).toMatchObject({ status: "active" });
      expect((sqlite.prepare("SELECT token_hash FROM accessory_client_links WHERE id = ?").get(link.linkId) as { token_hash: string }).token_hash).not.toBe(link.token);

      const intakeResponse = await getAccessoryIntake(new Request(`https://assessoria.test/api/accessory/intake/${link.token}`), env, link.token);
      expect(intakeResponse.status).toBe(200);
      expect(await intakeResponse.json()).toMatchObject({ ok: true, linkId: link.linkId, submissionAllowed: true });

      const request = () => new Request(`https://assessoria.test/api/accessory/intake/${link.token}/submissions`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ idempotencyKey: "submission-1", clientMessage: "Documentos do processo" }),
      });
      const first = await createAccessorySubmission(request(), env, link.token);
      expect(first.status).toBe(201);
      const firstBody = await first.json() as { submission: { id: string }; deduplicated: boolean };
      expect(firstBody.deduplicated).toBe(false);
      const duplicate = await createAccessorySubmission(request(), env, link.token);
      expect(duplicate.status).toBe(200);
      const duplicateBody = await duplicate.json() as { submission: { id: string }; deduplicated: boolean };
      expect(duplicateBody).toMatchObject({ deduplicated: true, submission: { id: firstBody.submission.id } });
      expect((sqlite.prepare("SELECT COUNT(*) AS total FROM accessory_submissions").get() as { total: number }).total).toBe(1);
      expect((sqlite.prepare("SELECT status, contact_id FROM accessory_process_cards WHERE submission_id = ?").get(firstBody.submission.id) as { status: string; contact_id: string })).toMatchObject({ status: "received", contact_id: "contact-1" });
      expect((sqlite.prepare("SELECT last_used_at FROM accessory_client_links WHERE id = ?").get(link.linkId) as { last_used_at: string | null }).last_used_at).not.toBeNull();

      const form = new FormData();
      form.set("submissionId", firstBody.submission.id);
      // precisa ser um PDF de verdade: o upload agora confere os primeiros bytes, não o tipo declarado
      form.set("file", new Blob([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]), "documento de teste"], { type: "application/pdf" }), "peticao.pdf");
      const fileResponse = await uploadAccessoryFile(new Request(`https://assessoria.test/api/accessory/intake/${link.token}/files`, { method: "POST", body: form }), env, link.token);
      expect(fileResponse.status).toBe(201);
      expect(await fileResponse.json()).toMatchObject({ deduplicated: false, file: { originalName: "peticao.pdf", mimeType: "application/pdf", status: "stored" } });
      expect((sqlite.prepare("SELECT COUNT(*) AS total FROM accessory_submission_files WHERE submission_id = ?").get(firstBody.submission.id) as { total: number }).total).toBe(1);
      expect((sqlite.prepare("SELECT COUNT(*) AS total FROM accessory_card_files WHERE card_id = (SELECT id FROM accessory_process_cards WHERE submission_id = ?)").get(firstBody.submission.id) as { total: number }).total).toBe(1);
      const cardId = (sqlite.prepare("SELECT id FROM accessory_process_cards WHERE submission_id = ?").get(firstBody.submission.id) as { id: string }).id;
      const cardResponse = await getAccessoryProcessCard(env, cardId);
      expect(await cardResponse.json()).toMatchObject({ card: { id: cardId, contactName: "Cliente Assessoria", files: [{ originalName: "peticao.pdf" }], extractedFields: [] } });

      // A equipe consegue abrir e baixar o arquivo recebido, com o nome original; sem arquivo => 404.
      const fileId = (sqlite.prepare("SELECT id FROM accessory_submission_files WHERE submission_id = ?").get(firstBody.submission.id) as { id: string }).id;
      const opened = await getAccessoryFile(env, fileId, new URL(`https://crm.test/api/accessory/files/${fileId}`));
      expect(opened.status).toBe(200);
      expect(await opened.text()).toBe("%PDF-1.7documento de teste");
      expect(opened.headers.get("Content-Disposition")).toBe('inline; filename="peticao.pdf"');
      const downloaded = await getAccessoryFile(env, fileId, new URL(`https://crm.test/api/accessory/files/${fileId}?download=1`));
      expect(downloaded.headers.get("Content-Disposition")).toBe('attachment; filename="peticao.pdf"');
      await expect(getAccessoryFile(env, "nao-existe", new URL("https://crm.test/api/accessory/files/x"))).rejects.toMatchObject({ status: 404 });

      const releaseResponse = await releaseAccessoryAccess(new Request("https://crm.test/api/accessory/access", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ contactId: "contact-1" }),
      }), env, admin);
      expect(releaseResponse.status).toBe(201);
      expect(await releaseResponse.json()).toMatchObject({ active: true, access: { contactId: "contact-1", contactName: "Cliente Assessoria" } });
      expect((sqlite.prepare("SELECT COUNT(*) AS total FROM accessory_client_links WHERE status = 'active'").get() as { total: number }).total).toBe(1);
      expect(await (await getAccessoryAccess(env)).json()).toMatchObject({ active: true, access: { contactId: "contact-1" } });
      expect(await getAccessoryIntake(new Request("https://assessoria.test/api/accessory/intake"), env, "")).toMatchObject({ status: 200 });

      const revokeResponse = await revokeAccessoryAccess(new Request("https://crm.test/api/accessory/access/revoke", { method: "POST", body: JSON.stringify({}), headers: { "content-type": "application/json" } }), env, admin);
      expect(revokeResponse.status).toBe(200);
      await expect(getAccessoryIntake(new Request("https://assessoria.test/api/accessory/intake"), env, "")).rejects.toMatchObject({ status: 404 });
    } finally { sqlite.close(); }
  });

  it("rejeita link revogado ou expirado e não expõe cards já movidos", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      loadSchema(sqlite);
      sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES (?, ?, ?, ?, ?, 'admin')")
        .run(admin.id, admin.name, admin.email, "hash", "salt");
      sqlite.prepare("INSERT INTO contacts (id, phone, name) VALUES (?, ?, ?)").run("contact-1", "5592888888888", "Cliente");
      const env = buildEnv(sqlite);
      const linkResponse = await createAccessoryClientLink(new Request("https://crm.test/api/accessory/client-links", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ contactId: "contact-1" }),
      }), env, admin);
      const link = await linkResponse.json() as { linkId: string; token: string };
      sqlite.prepare("UPDATE accessory_client_links SET status = 'revoked' WHERE id = ?").run(link.linkId);
      await expect(getAccessoryIntake(new Request("https://assessoria.test"), env, link.token)).rejects.toMatchObject({ status: 404 });

      sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, contact_id, status, idempotency_key) VALUES (?, ?, ?, 'pending_review', ?)")
        .run("submission-1", link.linkId, "contact-1", "submission-1");
      sqlite.prepare("INSERT INTO accessory_process_cards (id, submission_id, contact_id, status, title) VALUES (?, ?, ?, ?, ?)")
        .run("card-pending", "submission-1", "contact-1", "pending_review", "Processo pendente");
      sqlite.prepare("INSERT INTO accessory_process_cards (id, submission_id, contact_id, status, title) VALUES (?, ?, ?, ?, ?)")
        .run("card-moved", "submission-1", "contact-1", "registered_and_moved", "Processo cadastrado");
      const cardsResponse = await listAccessoryProcessCards(env, new URL("https://crm.test/api/accessory/process-cards"));
      expect(cardsResponse.status).toBe(200);
      expect(await cardsResponse.json()).toMatchObject({ cards: [{ id: "card-pending", title: "Processo pendente" }] });
    } finally { sqlite.close(); }
  });
});

/**
 * Faltava teste de purge/órfãos, e foi por isso que o defeito passou: o lote de exclusão tinha um DELETE numa
 * coluna inexistente e, como os arquivos do R2 eram apagados ANTES do lote, a transação desfazia o banco e deixava
 * o documento destruído com a linha intacta. Em 18/12/2026 isso custou 5 documentos de um cliente.
 */
describe("exclusão de envio da Assessoria", () => {
  function comEnvio() {
    const sqlite = new DatabaseSync(":memory:");
    loadSchema(sqlite);
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES (?, ?, ?, ?, ?, 'admin')")
      .run(admin.id, admin.name, admin.email, "hash", "salt");
    sqlite.prepare("INSERT INTO accessory_companies (id, legal_name, cnpj, created_by) VALUES ('emp', 'Empresa Ltda', '00000000000191', 'admin-1')").run();
    sqlite.prepare("INSERT INTO accessory_client_links (id, company_id, token_hash, status, expires_at, created_by) VALUES ('link', 'emp', 'h', 'active', '2099-12-31T23:59:59.999Z', 'admin-1')").run();
    sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, company_id, status, idempotency_key) VALUES ('sub', 'link', 'emp', 'received', 'idem-1')").run();
    for (const [id, key] of [["f1", "k1"], ["f2", "k2"]]) {
      sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, sha256, status, drive_file_id, drive_sync_status) VALUES (?, 'sub', ?, 'a.pdf', 'application/pdf', 10, ?, 'stored', ?, 'synced')").run(id, key, id, 'drive-' + id);
    }
    return { sqlite, env: buildEnv(sqlite) };
  }
  const noArmazenamento = async (env: AppEnv, key: string) => Boolean(await env.MEDIA.get(key));
  const guardar = async (env: AppEnv) => { await env.MEDIA.put("k1", new Uint8Array([1]).buffer); await env.MEDIA.put("k2", new Uint8Array([2]).buffer); };

  it("limpa envio órfão por completo: some do banco E do armazenamento, sem deixar linha mentindo", async () => {
    const { sqlite, env } = comEnvio();
    await guardar(env);
    const answer = await (await cleanupAccessoryOrphans(env, admin)).json() as { submissionsRemoved: number; filesRemoved: number };
    expect(answer).toMatchObject({ submissionsRemoved: 1, filesRemoved: 2 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_submissions").get()).toEqual({ n: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_submission_files").get()).toEqual({ n: 0 });
    expect(await noArmazenamento(env, "k1")).toBe(false);
    expect(await noArmazenamento(env, "k2")).toBe(false);
  });

  it("envio COM card não é tocado pela varredura, e o arquivo continua no armazenamento", async () => {
    const { sqlite, env } = comEnvio();
    await guardar(env);
    sqlite.prepare("INSERT INTO accessory_process_cards (id, submission_id, company_id) VALUES ('card', 'sub', 'emp')").run();
    expect(await (await cleanupAccessoryOrphans(env, admin)).json()).toMatchObject({ submissionsRemoved: 0, filesRemoved: 0 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_submission_files").get()).toEqual({ n: 2 });
    expect(await noArmazenamento(env, "k1")).toBe(true);
  });

  it("se o banco falhar, o documento NÃO é destruído: o arquivo continua no armazenamento", async () => {
    const { env } = comEnvio();
    await guardar(env);
    // simula exatamente a falha que existia (coluna inexistente derrubando o lote)
    (env.DB as unknown as { batch: unknown }).batch = async () => { throw new Error("no such column: submission_id"); };
    await expect(cleanupAccessoryOrphans(env, admin)).rejects.toThrow(/no such column/);
    expect(await noArmazenamento(env, "k1")).toBe(true);
    expect(await noArmazenamento(env, "k2")).toBe(true);
  });
});

/** A regra de ouro do item 1: documento sem segunda cópia não é apagado, nem pela varredura nem pela exclusão. */
describe("documento da Assessoria nunca é apagado sem cópia no Drive", () => {
  function semCopiaNoDrive() {
    const sqlite = new DatabaseSync(":memory:");
    loadSchema(sqlite);
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES (?, ?, ?, ?, ?, 'admin')")
      .run(admin.id, admin.name, admin.email, "hash", "salt");
    sqlite.prepare("INSERT INTO accessory_companies (id, legal_name, cnpj, created_by) VALUES ('emp', 'Empresa Ltda', '00000000000191', 'admin-1')").run();
    sqlite.prepare("INSERT INTO accessory_client_links (id, company_id, token_hash, status, expires_at, created_by) VALUES ('link', 'emp', 'h', 'active', '2099-12-31T23:59:59.999Z', 'admin-1')").run();
    sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, company_id, status, idempotency_key) VALUES ('sub', 'link', 'emp', 'received', 'idem-1')").run();
    // arquivo ainda SEM cópia no Drive: drive_file_id nulo
    sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, sha256, status, drive_sync_status) VALUES ('f1', 'sub', 'k1', 'a.pdf', 'application/pdf', 10, 'h1', 'stored', 'failed')").run();
    return { sqlite, env: buildEnv(sqlite) };
  }

  it("a varredura PRESERVA o envio órfão cujo documento ainda não tem cópia, e diz quantos", async () => {
    const { sqlite, env } = semCopiaNoDrive();
    await env.MEDIA.put("k1", new Uint8Array([1]).buffer);
    const answer = await (await cleanupAccessoryOrphans(env, admin)).json() as { submissionsRemoved: number; submissionsKept: number; filesKept: number };
    expect(answer).toMatchObject({ submissionsRemoved: 0, submissionsKept: 1, filesKept: 1 });
    // o documento continua inteiro: linha no banco E arquivo no armazenamento
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_submission_files").get()).toEqual({ n: 1 });
    expect(Boolean(await env.MEDIA.get("k1"))).toBe(true);
  });

  it("confirmada a cópia no Drive, a varredura seguinte limpa normalmente", async () => {
    const { sqlite, env } = semCopiaNoDrive();
    await env.MEDIA.put("k1", new Uint8Array([1]).buffer);
    await cleanupAccessoryOrphans(env, admin); // preservou
    sqlite.prepare("UPDATE accessory_submission_files SET drive_file_id = 'drive-1', drive_sync_status = 'synced' WHERE id = 'f1'").run();
    expect(await (await cleanupAccessoryOrphans(env, admin)).json()).toMatchObject({ submissionsRemoved: 1, filesRemoved: 1, submissionsKept: 0 });
    expect(Boolean(await env.MEDIA.get("k1"))).toBe(false);
  });

  it("excluir o último card não apaga o documento sem cópia, e avisa quem excluiu", async () => {
    const { sqlite, env } = semCopiaNoDrive();
    await env.MEDIA.put("k1", new Uint8Array([1]).buffer);
    sqlite.prepare("INSERT INTO accessory_process_cards (id, submission_id, company_id) VALUES ('card', 'sub', 'emp')").run();
    const answer = await (await deleteAccessoryProcessCard(env, admin, "card")).json() as { submissionRemoved: boolean; filesKept: number; aviso: string | null };
    expect(answer.submissionRemoved).toBe(false);
    expect(answer.filesKept).toBe(1);
    expect(answer.aviso).toMatch(/preservados porque ainda não têm cópia/);
    expect(Boolean(await env.MEDIA.get("k1"))).toBe(true);
  });
});

/** Item 2 (parcial): o conteúdo precisa provar que é o que diz ser. O tipo declarado é escolhido por quem envia. */
describe("validação do arquivo pelos bytes", () => {
  function comLinkAtivo() {
    const sqlite = new DatabaseSync(":memory:");
    loadSchema(sqlite);
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES (?, ?, ?, ?, ?, 'admin')")
      .run(admin.id, admin.name, admin.email, "hash", "salt");
    sqlite.prepare("INSERT INTO accessory_companies (id, legal_name, cnpj, created_by) VALUES ('emp', 'Empresa Ltda', '00000000000191', 'admin-1')").run();
    sqlite.prepare("INSERT INTO accessory_client_links (id, company_id, token_hash, status, expires_at, created_by) VALUES ('link', 'emp', 'h', 'active', '2099-12-31T23:59:59.999Z', 'admin-1')").run();
    sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, company_id, status, idempotency_key) VALUES ('sub', 'link', 'emp', 'received', 'idem-1')").run();
    return { sqlite, env: buildEnv(sqlite) };
  }
  const envia = (env: AppEnv, bytes: number[], type: string, name = "doc.pdf") => {
    const form = new FormData();
    form.set("submissionId", "sub");
    form.set("file", new File([new Uint8Array(bytes)], name, { type }));
    return uploadAccessoryFile(new Request("https://assessoria.test/api/accessory/intake/files", { method: "POST", body: form }), env, "");
  };

  it("recusa conteúdo que não é PDF nem imagem, mesmo declarado como PDF", async () => {
    const { env } = comLinkAtivo();
    // "<?php ..." rotulado como application/pdf: era isso que entrava antes
    const lixo = [0x3c, 0x3f, 0x70, 0x68, 0x70, 0x20, 0x65, 0x76, 0x69, 0x6c];
    await expect(envia(env, lixo, "application/pdf")).rejects.toThrow(/não é um PDF nem uma imagem válida/);
  });

  it("recusa quando o conteúdo não bate com o tipo declarado", async () => {
    const { env } = comLinkAtivo();
    const pngReal = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0];
    await expect(envia(env, pngReal, "application/pdf")).rejects.toThrow(/o conteúdo é PNG/);
  });

  it("aceita PDF de verdade", async () => {
    const { sqlite, env } = comLinkAtivo();
    const pdfReal = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25];
    const answer = await envia(env, pdfReal, "application/pdf");
    expect(answer.status).toBe(201);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_submission_files").get()).toEqual({ n: 1 });
  });
});

/**
 * Preparo das páginas: o agente na nuvem não alcança o nosso domínio, então o navegador de quem envia manda
 * texto e imagem de cada página. Sem isso o documento chega ao agente e ele não consegue ler.
 */
describe("páginas preparadas do documento", () => {
  function comArquivo() {
    const sqlite = new DatabaseSync(":memory:");
    loadSchema(sqlite);
    sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt, role) VALUES (?, ?, ?, ?, ?, 'admin')")
      .run(admin.id, admin.name, admin.email, "hash", "salt");
    sqlite.prepare("INSERT INTO accessory_companies (id, legal_name, cnpj, created_by) VALUES ('emp', 'Empresa Ltda', '00000000000191', 'admin-1')").run();
    sqlite.prepare("INSERT INTO accessory_client_links (id, company_id, token_hash, status, expires_at, created_by) VALUES ('link', 'emp', 'h', 'active', '2099-12-31T23:59:59.999Z', 'admin-1')").run();
    sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, company_id, status, idempotency_key) VALUES ('sub', 'link', 'emp', 'received', 'idem-1')").run();
    sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, sha256, status) VALUES ('arq', 'sub', 'k1', 'a.pdf', 'application/pdf', 10, 'h1', 'stored')").run();
    return { sqlite, env: buildEnv(sqlite) };
  }
  const manda = (env: AppEnv, page: number, total: number, text: string, comImagem = true) => {
    const form = new FormData();
    form.set("fileId", "arq");
    form.set("pageNumber", String(page));
    form.set("totalPages", String(total));
    form.set("text", text);
    if (comImagem) form.set("image", new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }), "p.jpg");
    return uploadAccessoryPage(new Request("https://assessoria.test/api/accessory/intake/pages", { method: "POST", body: form }), env, "");
  };

  it("guarda texto e imagem e só marca como pronto quando todas as páginas chegam", async () => {
    const { sqlite, env } = comArquivo();
    const primeira = await (await manda(env, 1, 3, "MANDADO DE CITACAO")).json() as { pronto: boolean; preparadas: number };
    expect(primeira).toMatchObject({ pronto: false, preparadas: 1 });
    expect(sqlite.prepare("SELECT pages_ready AS p FROM accessory_submission_files WHERE id = 'arq'").get()).toEqual({ p: 0 });
    await manda(env, 2, 3, "segunda");
    const ultima = await (await manda(env, 3, 3, "terceira")).json() as { pronto: boolean };
    expect(ultima.pronto).toBe(true);
    expect(sqlite.prepare("SELECT pages, pages_ready AS pronto FROM accessory_submission_files WHERE id = 'arq'").get()).toEqual({ pages: 3, pronto: 1 });
    expect(sqlite.prepare("SELECT text, image_key AS img FROM accessory_submission_pages WHERE page_number = 1").get())
      .toEqual({ text: "MANDADO DE CITACAO", img: "accessory-pages/arq/p1.jpg" });
  });

  it("reenviar a mesma página substitui, não duplica", async () => {
    const { sqlite, env } = comArquivo();
    await manda(env, 1, 1, "primeira versao");
    await manda(env, 1, 1, "versao corrigida");
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_submission_pages").get()).toEqual({ n: 1 });
    expect(sqlite.prepare("SELECT text FROM accessory_submission_pages").get()).toEqual({ text: "versao corrigida" });
  });

  it("recusa página de arquivo que não é deste link, e número de página inválido", async () => {
    const { sqlite, env } = comArquivo();
    sqlite.prepare("INSERT INTO accessory_client_links (id, company_id, token_hash, status, expires_at, created_by) VALUES ('outro', 'emp', 'h2', 'active', '2099-12-31T23:59:59.999Z', 'admin-1')").run();
    sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, company_id, status, idempotency_key) VALUES ('sub2', 'outro', 'emp', 'received', 'idem-2')").run();
    sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, sha256, status) VALUES ('alheio', 'sub2', 'k2', 'b.pdf', 'application/pdf', 10, 'h2', 'stored')").run();
    const form = new FormData();
    form.set("fileId", "alheio"); form.set("pageNumber", "1"); form.set("totalPages", "1"); form.set("text", "x");
    // o link ativo mais recente é 'outro'; mandar para o arquivo de 'sub' (link antigo) tem de falhar
    await expect(uploadAccessoryPage(new Request("https://assessoria.test/x", { method: "POST", body: form }), env, "token-inexistente")).rejects.toThrow();
    await expect(manda(env, 0, 1, "x")).rejects.toThrow(/página inválido/);
    await expect(manda(env, 2, 1, "x")).rejects.toThrow(/Total de páginas inválido/);
  });
});
