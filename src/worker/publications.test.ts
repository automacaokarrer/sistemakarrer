import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { addCountedDays, calculateInternalDeadlines, classifyPublicationText, djenItemText, extractDeadline, formatCnj, isBusinessDay, isCriminalPublication, linkPublicationProcess, listPublications, manausDate, nextBusinessDay, normalizeCnj, publicationsReport, publicationsReportItems, publicationSubject, publicationUrgencyLevel } from "./publications";
import type { AppEnv, SessionUser } from "./types";

describe("fuso operacional de intimações", () => {
  it("considera o dia de Manaus para exibir o que foi recebido hoje", () => {
    expect(manausDate(new Date("2026-10-27T03:59:59.000Z"))).toBe("2026-10-26");
    expect(manausDate(new Date("2026-10-27T04:00:00.000Z"))).toBe("2026-10-27");
  });
});

describe("normalização das publicações judiciais", () => {
  it("normaliza e formata número CNJ", () => {
    const raw = "0001234-56.2026.8.04.0001";
    expect(normalizeCnj(raw)).toBe("00012345620268040001");
    expect(formatCnj("00012345620268040001")).toBe(raw);
  });

  it("recusa identificador que não tem 20 dígitos", () => {
    expect(normalizeCnj("123")).toBeNull();
    expect(formatCnj("123")).toBe("123");
  });

  it("identifica prazo expresso sem confirmar a validade jurídica", () => {
    expect(extractDeadline("Intime-se a parte para manifestação no prazo de 10 dias úteis.")).toMatchObject({ days: 10, method: "business" });
    expect(extractDeadline("O pagamento deverá ocorrer em 5 dias corridos.")).toMatchObject({ days: 5, method: "calendar" });
    expect(extractDeadline("A parte deverá se manifestar em 15 (quinze) dias úteis.")).toMatchObject({ days: 15, method: "business" });
    expect(extractDeadline("Cumpra-se em 1 dia útil.")).toMatchObject({ days: 1, method: "business" });
    expect(extractDeadline("Texto sem prazo")).toBeNull();
  });

  it("reconhece prazo sem a palavra úteis/corridos, desde que precedido de 'prazo de'", () => {
    expect(extractDeadline("Intime-se a parte Recorrida para apresentar contrarrazões no prazo de 15 (quinze) dias.")).toMatchObject({ days: 15, method: "business" });
    expect(extractDeadline("Manifeste-se no prazo de 5 dias.")).toMatchObject({ days: 5, method: "business" });
  });

  it("não confunde prazo de dias com um prazo em anos ou sem a palavra prazo", () => {
    expect(extractDeadline("suspensa pelo prazo de 5 (cinco) anos, durante o qual a obrigação poderá ser executada")).toBeNull();
    expect(extractDeadline("o imóvel foi vistoriado há 30 dias")).toBeNull();
  });

  it("não inventa prazo quando o despacho só dá ciência, sem determinar providência com prazo", () => {
    expect(extractDeadline("Fica V. Sa. intimado para tomar ciência do Despacho proferido nos autos. Considerando o encerramento da instrução processual, faça-se concluso o processo para decisão. Cumpra-se.")).toBeNull();
  });

  it("lê o campo de teor usado pela resposta real do DJEN", () => {
    expect(djenItemText({ texto: "<p>Intimação&nbsp;para manifestação.</p>" })).toBe("Intimação para manifestação.");
    expect(djenItemText({ texto: "<p>DistribuiÃ§Ã£o&nbsp;Processual do Segundo Grau.</p>" })).toBe("Distribuição Processual do Segundo Grau.");
    // Regressão: teor do DJEN com <style>...</style> não pode vazar CSS como texto.
    expect(djenItemText({ texto: '<style type="text/css">body{ padding: 10px; font-family: Times New Roman; font-size:13pt }; #divHeader{ line-height:25px; margin-bottom:30px }</style><div id="divBody"><p>PROCEDIMENTO Nº 1028034-82.2026.8.13.0433 ATO ORDINÁRIO</p></div>' })).toBe("PROCEDIMENTO Nº 1028034-82.2026.8.13.0433 ATO ORDINÁRIO");
  });

  it("classifica o assunto jurídico em vez de deixar tudo como publicação genérica", () => {
    expect(classifyPublicationText("Ficam apresentadas contrarrazões no prazo legal.")).toBe("Contrarrazões");
    expect(classifyPublicationText("O pagamento deverá ser comprovado nos autos.")).toBe("Pagamento");
    expect(classifyPublicationText("Designada audiência de conciliação.")).toBe("Audiência");
    expect(publicationSubject("Outra publicação", "Intimação para manifestação", "Intimação")).toBe("Manifestação");
  });

  it("identifica publicações criminais pelo órgão julgador ou classe processual", () => {
    expect(isCriminalPublication("8ª Vara Criminal da Comarca de Manaus - Criminal", "AçãO PENAL - PROCEDIMENTO SUMARíSSIMO")).toBe(true);
    expect(isCriminalPublication("Câmara Criminal", "APELAçãO CRIMINAL")).toBe(true);
    expect(isCriminalPublication("Vara Única da Comarca de Borba - Juizado Especializado da Violência Doméstica (Maria da Penha)", "AçãO PENAL - PROCEDIMENTO ORDINáRIO")).toBe(true);
    expect(isCriminalPublication("1ª Vara Cível", "PROCEDIMENTO COMUM CíVEL")).toBe(false);
    expect(isCriminalPublication(null, null)).toBe(false);
    // Regressão: "jurisdicional" contém a substring "juri" — não deve casar.
    expect(isCriminalPublication("TJMG - 1ª Unidade Jurisdicional do Juizado Especial - 1º JD da Comarca de Montes Claros", "PROCEDIMENTO DO JUIZADO ESPECIAL CíVEL")).toBe(false);
    // Regressão: "penalidade" contém "penal" — não deve casar quando não é palavra isolada.
    expect(isCriminalPublication("Vara Cível", "Cobrança de penalidade contratual")).toBe(false);
  });

  it("classifica a urgência de uma intimação pela proximidade do prazo fatal", () => {
    expect(publicationUrgencyLevel(null, "2026-10-22")).toBe("prioritario");
    expect(publicationUrgencyLevel("2026-10-20", "2026-10-22")).toBe("prioritario");
    expect(publicationUrgencyLevel("2026-10-23", "2026-10-22")).toBe("prioritario");
    expect(publicationUrgencyLevel("2026-10-24", "2026-10-22")).toBe("urgente");
    expect(publicationUrgencyLevel("2026-10-27", "2026-10-22")).toBe("urgente");
    expect(publicationUrgencyLevel("2026-10-28", "2026-10-22")).toBe("medio");
    expect(publicationUrgencyLevel("2026-11-15", "2026-10-22")).toBe("medio");
  });
});

describe("motor operacional de datas", () => {
  it("pula fim de semana e feriado informado", () => {
    expect(isBusinessDay("2026-10-17")).toBe(false);
    expect(nextBusinessDay("2026-10-16")).toBe("2026-10-19");
    expect(nextBusinessDay("2026-10-19", new Set(["2026-10-20"]))).toBe("2026-10-21");
  });

  it("conta dias úteis e corridos a partir do primeiro dia contado", () => {
    expect(addCountedDays("2026-10-19", 5, "business")).toBe("2026-10-23");
    expect(addCountedDays("2026-10-19", 5, "calendar")).toBe("2026-10-23");
    expect(addCountedDays("2026-10-19", 5, "business", new Set(["2026-10-21"]))).toBe("2026-10-26");
  });

  it("calcula metas internas separadas do vencimento legal sugerido", () => {
    expect(calculateInternalDeadlines("2026-10-19", 10, "business")).toEqual({ ideal: "2026-10-21", critical: "2026-10-28", legal: "2026-10-30" });
  });

  it("mantém o prazo ideal pelo menos 5 dias úteis antes do fatal", () => {
    expect(calculateInternalDeadlines("2026-10-16", 5, "business")).toEqual({ ideal: "2026-10-13", critical: "2026-10-20", legal: "2026-10-22" });
  });
});

describe("relatório de intimações", () => {
  function dayOffset(days: number): string {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  }

  function fixture() {
    const db = new DatabaseSync(":memory:");
    for (const name of ["0001_initial.sql", "0002_user_access.sql", "0003_email_confirmation.sql", "0025_judicial_publications.sql", "0114_publication_found_by.sql"]) {
      db.exec(readFileSync(join(process.cwd(), "migrations", name), "utf8"));
    }
    db.exec(`
      CREATE TABLE tasks (id TEXT PRIMARY KEY, process_id TEXT, status TEXT, assignee_id TEXT, updated_at TEXT);
      CREATE TABLE process_timeline (
        id TEXT PRIMARY KEY,
        process_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT,
        source TEXT NOT NULL,
        happened_at TEXT NOT NULL,
        created_by TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      INSERT INTO users (id, name, email, password_hash, password_salt, role, email_verified) VALUES
        ('admin', 'Admin', 'admin@example.test', 'h', 's', 'admin', 1);
      INSERT INTO monitored_lawyers (id, full_name, oab_number, oab_state, normalized_identifier) VALUES
        ('lawyer-1', 'Advogada Um', '1111', 'AM', 'am1111'),
        ('lawyer-2', 'Advogado Dois', '2222', 'AM', 'am2222');
    `);
    const insertPublication = (id: string, overrides: Record<string, SQLInputValue>) => {
      const row = { tribunal: 'TJAM', operational_status: 'new', published_on: dayOffset(-5), original_text: 'Texto', content_hash: id, ...overrides };
      db.prepare(`INSERT INTO judicial_publications (id, content_hash, cnj_number, tribunal, operational_status, published_on, original_text)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, row.content_hash, id, row.tribunal, row.operational_status, row.published_on, row.original_text);
    };
    const env = {
      DB: { prepare: (sql: string) => ({ bind: (...values: SQLInputValue[]) => {
        const statement = db.prepare(sql);
        return {
          first: async () => statement.get(...values) ?? null,
          all: async () => ({ results: statement.all(...values) }),
          run: async () => statement.run(...values),
        };
      } }) },
    } as unknown as AppEnv;
    const admin = { id: "admin", role: "admin" } as SessionUser;
    return { db, env, admin, insertPublication };
  }

  it("agrupa por status, advogado e tribunal, e classifica prazo cumprido/perdido/pendente", async () => {
    const { db, env, admin, insertPublication } = fixture();
    try {
      insertPublication("pub-1", { tribunal: "TJAM", operational_status: "completed", published_on: dayOffset(-10) });
      insertPublication("pub-2", { tribunal: "TJAM", operational_status: "in_analysis", published_on: dayOffset(-8) });
      insertPublication("pub-3", { tribunal: "TRT11", operational_status: "new", published_on: dayOffset(-3) });
      insertPublication("pub-4-fora-do-periodo", { tribunal: "TRT11", operational_status: "new", published_on: dayOffset(-40) });
      db.exec(`
        INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES
          ('pub-1', 'lawyer-1', 'recipient'),
          ('pub-2', 'lawyer-1', 'recipient'),
          ('pub-3', 'lawyer-2', 'recipient');
      `);
      db.prepare(`INSERT INTO publication_deadlines (id, publication_id, kind, due_on, status) VALUES (?, 'pub-1', 'legal', ?, 'confirmed')`).run("deadline-1", dayOffset(-5));
      db.prepare(`INSERT INTO publication_actions (id, publication_id, action_type, done_at) VALUES (?, 'pub-1', 'completed', ?)`).run("action-1", dayOffset(-6) + "T10:00:00.000Z");
      db.prepare(`INSERT INTO publication_deadlines (id, publication_id, kind, due_on, status) VALUES (?, 'pub-2', 'legal', ?, 'confirmed')`).run("deadline-2", dayOffset(-2));
      db.prepare(`INSERT INTO publication_deadlines (id, publication_id, kind, due_on, status) VALUES (?, 'pub-3', 'legal', ?, 'confirmed')`).run("deadline-3", dayOffset(5));

      const result = await publicationsReport(env, admin, new URL("https://crm.test/api/publications/report"));
      expect(result.status).toBe(200);
      const data = await result.json() as {
        total: number;
        byStatus: Array<{ status: string; total: number }>;
        byLawyer: Array<{ lawyerId: string; lawyerName: string; total: number }>;
        byTribunal: Array<{ tribunal: string; total: number }>;
        deadlines: { onTime: number; missed: number; pending: number; noDeadline: number };
      };
      expect(data.total).toBe(3);
      expect(data.byStatus).toEqual(expect.arrayContaining([
        { status: "completed", total: 1 }, { status: "in_analysis", total: 1 }, { status: "new", total: 1 },
      ]));
      expect(data.byLawyer).toEqual(expect.arrayContaining([
        { lawyerId: "lawyer-1", lawyerName: "Advogada Um", total: 2 }, { lawyerId: "lawyer-2", lawyerName: "Advogado Dois", total: 1 },
      ]));
      expect(data.byTribunal).toEqual(expect.arrayContaining([{ tribunal: "TJAM", total: 2 }, { tribunal: "TRT11", total: 1 }]));
      expect(data.deadlines).toEqual({ onTime: 1, missed: 1, pending: 1, noDeadline: 0 });
    } finally { db.close(); }
  });

  it("itens do PDF: traz cada intimação com dados e texto, respeita os filtros, trunca texto enorme e não leva o texto de ata", async () => {
    const { db, env, admin, insertPublication } = fixture();
    try {
      insertPublication("pub-1", { tribunal: "TJAM", operational_status: "new", published_on: dayOffset(-4), original_text: "SENTENÇA Julgo procedente o pedido. Publique-se." });
      insertPublication("pub-2", { tribunal: "TRT11", operational_status: "new", published_on: dayOffset(-3), original_text: "x".repeat(25_000) });
      insertPublication("pub-3", { tribunal: "TJAM", operational_status: "new", published_on: dayOffset(-2), original_text: "ata ".repeat(8_000) });
      db.exec("UPDATE judicial_publications SET classification = 'Ata de sessão' WHERE id = 'pub-3'");
      db.exec("INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES ('pub-1', 'lawyer-1', 'recipient'), ('pub-2', 'lawyer-2', 'recipient')");
      const call = async (query = "") => await (await publicationsReportItems(env, admin, new URL("https://crm.test/api/publications/report/items" + query))).json() as { total: number; shown: number; truncated: boolean; items: Array<Record<string, any>> };
      const all = await call();
      expect(all).toMatchObject({ total: 3, shown: 3, truncated: false });
      expect(all.items.map((item) => item.id)).toEqual(["pub-1", "pub-2", "pub-3"]); // ordem cronológica
      expect(all.items[0]).toMatchObject({ text: "SENTENÇA Julgo procedente o pedido. Publique-se.", textNote: null });
      expect(all.items[0].lawyers).toEqual(["Advogada Um"]);
      expect(all.items[1].text).toHaveLength(20_000);
      expect(all.items[1].textNote).toContain("truncado");
      expect(all.items[2].text).toBeNull();
      expect(all.items[2].textNote).toContain("Ata de sessão");
      expect((await call("?tribunal=TRT11")).items.map((item) => item.id)).toEqual(["pub-2"]);
      expect((await call("?lawyerId=lawyer-1")).items.map((item) => item.id)).toEqual(["pub-1"]);
    } finally { db.close(); }
  });

  it("filtra por advogado, status e tribunal", async () => {
    const { db, env, admin, insertPublication } = fixture();
    try {
      insertPublication("pub-1", { tribunal: "TJAM", operational_status: "completed" });
      insertPublication("pub-2", { tribunal: "TRT11", operational_status: "new" });
      db.exec(`INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES ('pub-1', 'lawyer-1', 'recipient'), ('pub-2', 'lawyer-2', 'recipient');`);

      const byTribunal = await publicationsReport(env, admin, new URL("https://crm.test/api/publications/report?tribunal=TJAM"));
      expect((await byTribunal.json() as { total: number }).total).toBe(1);

      const byStatus = await publicationsReport(env, admin, new URL("https://crm.test/api/publications/report?status=new"));
      expect((await byStatus.json() as { total: number }).total).toBe(1);

      const byLawyer = await publicationsReport(env, admin, new URL("https://crm.test/api/publications/report?lawyerId=lawyer-2"));
      expect((await byLawyer.json() as { total: number }).total).toBe(1);
    } finally { db.close(); }
  });

  it("avisa sobre CNJ diferente e permite seguir somente com confirmacao explicita", async () => {
    const { db, env, admin, insertPublication } = fixture();
    try {
      insertPublication("00012345620268040001", { original_text: "Intimacao do processo 0001234-56.2026.8.04.0001" });
      db.prepare("INSERT INTO legal_processes (id, normalized_cnj, cnj_number, title) VALUES (?, ?, ?, ?)").run("process-wrong", "00098765420268040002", "0009876-54.2026.8.04.0002", "Processo diferente");
      const request = new Request("https://crm.test/api/publications/00012345620268040001/process", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ processId: "process-wrong" }),
      });
      await expect(linkPublicationProcess(request, env, admin, "00012345620268040001")).rejects.toMatchObject({ status: 409 });
      expect(db.prepare("SELECT process_id FROM judicial_publications WHERE id = ?").get("00012345620268040001")).toMatchObject({ process_id: null });
      const confirmedRequest = new Request("https://crm.test/api/publications/00012345620268040001/process", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ processId: "process-wrong", confirmDifferentCnj: true }),
      });
      const confirmed = await linkPublicationProcess(confirmedRequest, env, admin, "00012345620268040001");
      expect(confirmed.status).toBe(200);
      expect(db.prepare("SELECT process_id FROM judicial_publications WHERE id = ?").get("00012345620268040001")).toMatchObject({ process_id: "process-wrong" });
    } finally { db.close(); }
  });

  it("informa na listagem de onde veio a intimação (busca por OAB ou varredura do processo)", async () => {
    const { db, env } = fixture();
    try {
      db.prepare(`INSERT INTO judicial_publications (id, content_hash, cnj_number, tribunal, original_text, operational_status, published_on, found_by)
        VALUES (?, ?, ?, 'TJAM', 'Teor', 'new', '2026-12-17', ?)`).run("pub-oab", "hash-oab", "00012345620268040001", null);
      db.prepare(`INSERT INTO judicial_publications (id, content_hash, cnj_number, tribunal, original_text, operational_status, published_on, found_by)
        VALUES (?, ?, ?, 'TJAM', 'Teor', 'new', '2026-12-17', ?)`).run("pub-varredura", "hash-varredura", "00012345620268040002", "varredura");
      const admin = { id: "admin", name: "Admin", email: "admin@example.test", role: "admin", avatarUrl: null, professionalRole: null, publicationsAll: true, permissions: { chat: true, leads: true, clients: true, publications: true, settings: true } } as SessionUser;

      const response = await listPublications(env, admin, new URL("https://crm.test/api/publications"));
      const payload = await response.json() as { publications: Array<{ id: string; foundBy: string | null }> };
      const porId = Object.fromEntries(payload.publications.map((item) => [item.id, item.foundBy]));
      expect(porId["pub-varredura"]).toBe("varredura");
      expect(porId["pub-oab"]).toBeNull();
    } finally { db.close(); }
  });

  it("permite a equipe com permissao de publicacoes e busca processo, assunto e resumo sem acento", async () => {
    const { db, env } = fixture();
    try {
      db.prepare("INSERT INTO legal_processes (id, normalized_cnj, cnj_number, title) VALUES (?, ?, ?, ?)").run("process-1", "00012345620268040001", "0001234-56.2026.8.04.0001", "Processo especial Ribeiro");
      db.prepare(`INSERT INTO judicial_publications (id, content_hash, process_id, cnj_number, tribunal, original_text, summary_json, suggested_action, operational_status, published_on)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', ?)`)
        .run("pub-search", "hash-search", "process-1", "00012345620268040001", "TJAM", "Teor sem o termo principal", JSON.stringify({ subject: "Audiência de instrução" }), "Conferir documentos urgentes", "2026-10-27");
      db.prepare("INSERT INTO publication_lawyers (publication_id, lawyer_id, relation_type) VALUES (?, ?, 'recipient')").run("pub-search", "lawyer-1");
      const teamUser = { id: "attendant", name: "Atendente", email: "attendant@example.test", role: "attendant", avatarUrl: null, professionalRole: null, publicationsAll: true, permissions: { chat: true, leads: true, clients: true, publications: true, settings: false } } as SessionUser;

      const byProcess = await listPublications(env, teamUser, new URL("https://crm.test/api/publications?q=Ribeiro"));
      expect((await byProcess.json() as { pagination: { total: number } }).pagination.total).toBe(1);

      const bySubject = await listPublications(env, teamUser, new URL("https://crm.test/api/publications?q=audiencia"));
      expect((await bySubject.json() as { pagination: { total: number } }).pagination.total).toBe(1);

      db.prepare(`INSERT INTO judicial_publications (id, content_hash, process_id, cnj_number, tribunal, original_text, operational_status, published_on)
        VALUES (?, ?, ?, ?, ?, ?, 'new', ?)`)
        .run("pub-mismatch", "hash-mismatch", "process-1", "00098765420268040002", "TJAM", "Publicação de outro processo do mesmo autor", "2026-10-28");
      const byFormattedCnj = await listPublications(env, teamUser, new URL("https://crm.test/api/publications?q=0001234-56.2026.8.04.0001"));
      const byFormattedCnjPayload = await byFormattedCnj.json() as { publications: Array<{ id: string }>; pagination: { total: number } };
      expect(byFormattedCnjPayload.pagination.total).toBe(1);
      expect(byFormattedCnjPayload.publications[0]?.id).toBe("pub-search");
    } finally { db.close(); }
  });
});
