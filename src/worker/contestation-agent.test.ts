import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import {
  contestationFromMcp, createContestationCase, deleteContestationCase, getContestationCaseData, mcpContestCases, mcpReadContestFile, mcpSaveContestData,
  setContestationCaseStatus, updateContestationData, uploadContestationFile, uploadContestationPage,
} from "./contestation-agent";
import { FIELD_DEFS, SECTIONS, missingDocuments, normalizeContestationData, parseFieldValue, fieldDef } from "./contestation-data";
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
  const objects = new Map<string, ArrayBuffer>();
  const MEDIA = {
    put: async (key: string, body: ArrayBuffer | ReadableStream | null) => { objects.set(key, body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer()); },
    get: async (key: string) => (objects.has(key) ? { body: new Response(objects.get(key)!).body, arrayBuffer: async () => objects.get(key)! } : null),
    list: async ({ prefix }: { prefix: string }) => ({ objects: [...objects.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })) }),
    delete: async (keys: string[]) => { for (const key of keys) objects.delete(key); },
  };
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) }, MEDIA } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u1', 'Ana', 'ana@k.test', 'h', 's')").run();
  return { sqlite, env, objects, user: { id: "u1", name: "Ana", role: "admin" } as SessionUser };
}

const jsonRequest = (method: string, body: unknown) => new Request("https://crm.test/api/x", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const fileRequest = () => new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/pdf", "Content-Length": "4" }, body: new Uint8Array(4) });

async function caseWithFile(ctx: ReturnType<typeof setup>) {
  const created = await (await createContestationCase(jsonRequest("POST", { title: "Caso Fictício" }), ctx.env, ctx.user)).json() as { id: string };
  const file = await (await uploadContestationFile(fileRequest(), ctx.env, ctx.user, created.id, new URL("https://crm.test/x?filename=inicial.pdf&pages=3"))).json() as { id: string };
  return { caseId: created.id, fileId: file.id };
}

describe("dados da contestação", () => {
  it("tem os campos das 8 seções e chaves únicas", () => {
    expect(SECTIONS).toHaveLength(9);
    expect(new Set(FIELD_DEFS.map((field) => field.key)).size).toBe(FIELD_DEFS.length);
    expect(fieldDef("processo.cnj")?.type).toBe("text");
  });

  it("valida cada tipo de campo", () => {
    expect(parseFieldValue(fieldDef("contrato.data")!, "2019-06-25")).toBe("2019-06-25");
    expect(() => parseFieldValue(fieldDef("contrato.data")!, "25/06/2019")).toThrow(/AAAA-MM-DD/);
    expect(() => parseFieldValue(fieldDef("contrato.data")!, "2019-02-30")).toThrow(/AAAA-MM-DD/);
    expect(parseFieldValue(fieldDef("contrato.valor_total")!, 7506300)).toBe(7506300);
    expect(() => parseFieldValue(fieldDef("contrato.valor_total")!, 75.5)).toThrow(/inválido/);
    expect(parseFieldValue(fieldDef("processo.rito")!, "juizado")).toBe("juizado");
    expect(() => parseFieldValue(fieldDef("processo.rito")!, "outro")).toThrow(/opção inválida/);
    expect(parseFieldValue(fieldDef("processo.cnj")!, "   ")).toBeNull();
  });

  it("modo do Claude: valor inválido vira pendência; modo da tela recusa", () => {
    const input = { fields: { "contrato.data": { value: "ontem" }, "processo.cnj": { value: "0000000-00.0000.0.00.0000" } } };
    const soft = normalizeContestationData(input, { strict: false });
    expect(soft.fields["contrato.data"]).toBeUndefined();
    expect(soft.fields["processo.cnj"].value).toBe("0000000-00.0000.0.00.0000");
    expect(soft.pendencies.join(" ")).toMatch(/Data do contrato/);
    expect(() => normalizeContestationData(input, { strict: true })).toThrow(/Data do contrato/);
    expect(() => normalizeContestationData({ fields: { "campo.inexistente": { value: "x" } } })).toThrow(/desconhecido/);
  });

  it("documentos que faltam", () => {
    expect(missingDocuments([null, "contrato"])).toEqual(["peticao_inicial", "citacao", "relatorio_financeiro"]);
    expect(missingDocuments(["peticao_inicial", "citacao", "contrato", "relatorio_financeiro", "outro"])).toEqual([]);
  });
});

describe("agente de contestação (servidor)", () => {
  it("cria o caso, recebe arquivo e página e lista para o Claude", async () => {
    const ctx = setup();
    const { caseId, fileId } = await caseWithFile(ctx);
    const form = new FormData(); form.set("text", "Texto da página 1"); form.set("image", new Blob([new Uint8Array([255, 216])], { type: "image/jpeg" }), "p.jpg");
    await uploadContestationPage(new Request("https://crm.test/x", { method: "POST", body: form }), ctx.env, caseId, fileId, 1);
    await setContestationCaseStatus(jsonRequest("PATCH", { status: "awaiting_read" }), ctx.env, ctx.user, caseId);
    const listed = await mcpContestCases(ctx.env, {}) as { total: number; casos: Array<{ arquivos: Array<{ id: string }> }> };
    expect(listed.total).toBe(1);
    expect(listed.casos[0].arquivos[0].id).toBe(fileId);
    const read = await mcpReadContestFile(ctx.env, { caso_id: caseId, arquivo_id: fileId, pagina_inicial: 1, quantidade: 3 });
    expect(read.blocks[0].text).toContain("Texto da página 1");
    expect(read.blocks.some((block) => block.type === "image")).toBe(true);
    expect(read.summary.proxima_pagina).toBeNull();
    await expect(uploadContestationPage(new Request("https://crm.test/x", { method: "POST", body: form }), ctx.env, caseId, fileId, 9)).rejects.toThrow(/fora do intervalo/);
  });

  it("o Claude grava dados com origem, classifica documentos e o caso vira 'lido'", async () => {
    const ctx = setup();
    const { caseId, fileId } = await caseWithFile(ctx);
    const result = await mcpSaveContestData(ctx.env, ctx.user, {
      caso_id: caseId,
      campos: { "processo.cnj": { valor: "0000000-00.0000.0.00.0000", arquivo_id: fileId, pagina: 1 }, "contrato.valor_total": { valor: 75063.5, arquivo_id: fileId, pagina: 2 }, "contrato.data": { valor: "sem data" } },
      pedidos_do_autor: [{ texto: "Danos morais", valor: 40000, arquivo_id: fileId, pagina: 3 }],
      documentos: [{ arquivo_id: fileId, tipo: "peticao_inicial" }, { arquivo_id: "nao-existe", tipo: "contrato" }],
      pendencias: ["Relatório financeiro não enviado"],
    }) as { campos_gravados: number; documentos_classificados: number };
    expect(result.campos_gravados).toBe(2);
    expect(result.documentos_classificados).toBe(1);
    const detail = await getContestationCaseData(ctx.env, caseId);
    expect(detail.status).toBe("read");
    expect(detail.data.fields["contrato.valor_total"]).toEqual({ value: 7506350, source: { fileId, fileName: "inicial.pdf", page: 2 } });
    expect(detail.data.requests).toEqual([{ text: "Danos morais", valueCents: 4000000, source: { fileId, fileName: "inicial.pdf", page: 3 } }]);
    expect(detail.data.pendencies.join(" ")).toMatch(/Relatório financeiro não enviado/);
    expect(detail.data.pendencies.join(" ")).toMatch(/Data do contrato/);
    expect(detail.missingDocuments).toEqual(["citacao", "contrato", "relatorio_financeiro"]);
    expect(detail.missingFields).toContain("processo.rito");
    expect(detail.missingFields).not.toContain("processo.cnj");
  });

  it("origem apontando para arquivo de outro caso é descartada", () => {
    const data = contestationFromMcp({ campos: { "processo.cnj": { valor: "1", arquivo_id: "x", pagina: 4 } } }, () => null);
    expect(data.fields["processo.cnj"].source).toEqual({ fileId: "x", fileName: null, page: 4 });
  });

  it("campo corrigido pela pessoa não é sobrescrito pelo Claude e a conferência trava novas gravações", async () => {
    const ctx = setup();
    const { caseId, fileId } = await caseWithFile(ctx);
    await mcpSaveContestData(ctx.env, ctx.user, { caso_id: caseId, campos: { "processo.cnj": { valor: "ERRADO", arquivo_id: fileId, pagina: 1 }, "partes.autor_nome": { valor: "Fulana", arquivo_id: fileId, pagina: 1 } } });
    const before = await getContestationCaseData(ctx.env, caseId);
    const edited = { ...before.data, fields: { ...before.data.fields, "processo.cnj": { value: "CERTO", source: before.data.fields["processo.cnj"].source } } };
    const updated = await (await updateContestationData(jsonRequest("PATCH", { data: edited }), ctx.env, ctx.user, caseId)).json() as Awaited<ReturnType<typeof getContestationCaseData>>;
    expect(updated.data.fields["processo.cnj"].manual).toBe(true);
    expect(updated.data.fields["partes.autor_nome"].manual).toBeUndefined();
    // O Claude grava de novo: o campo da pessoa fica; o outro é atualizado; vazio do Claude não apaga valor existente.
    await mcpSaveContestData(ctx.env, ctx.user, { caso_id: caseId, campos: { "processo.cnj": { valor: "OUTRO" }, "partes.autor_nome": { valor: "Fulana de Tal", arquivo_id: fileId, pagina: 2 }, "partes.reus": { valor: null } } });
    const after = await getContestationCaseData(ctx.env, caseId);
    expect(after.data.fields["processo.cnj"].value).toBe("CERTO");
    expect(after.data.fields["partes.autor_nome"].value).toBe("Fulana de Tal");
    // Conferido: nada mais é gravado pelo Claude.
    const reviewed = await (await updateContestationData(jsonRequest("PATCH", { reviewed: true }), ctx.env, ctx.user, caseId)).json() as { reviewedAt: string | null };
    expect(reviewed.reviewedAt).toBeTruthy();
    await expect(mcpSaveContestData(ctx.env, ctx.user, { caso_id: caseId, campos: {} })).rejects.toThrow(/já foram conferidos/);
    // Só a estratégia (ou o cálculo) mudou: a conferência dos dados continua valendo.
    const strategyOnly = await (await updateContestationData(jsonRequest("PATCH", { data: { ...after.data, strategy: { overrides: { corretagem: "on" }, settlement: "Proposta do advogado" } } }), ctx.env, ctx.user, caseId)).json() as Awaited<ReturnType<typeof getContestationCaseData>>;
    expect(strategyOnly.reviewedAt).toBeTruthy();
    expect(strategyOnly.data.strategy).toEqual({ overrides: { corretagem: "on" }, settlement: "Proposta do advogado" });
    // Mexer em campo ou pedido reabre a conferência.
    const reopened = await (await updateContestationData(jsonRequest("PATCH", { data: { ...strategyOnly.data, fields: { ...strategyOnly.data.fields, "processo.cnj": { value: "OUTRO NUMERO", source: null } } } }), ctx.env, ctx.user, caseId)).json() as { reviewedAt: string | null };
    expect(reopened.reviewedAt).toBeNull();
  });

  it("parâmetros do cálculo: padrão, validação e o Claude não apaga o que o advogado preencheu", async () => {
    const ctx = setup();
    const { caseId } = await caseWithFile(ctx);
    const first = await getContestationCaseData(ctx.env, caseId);
    expect(first.data.calc.deadline).toMatchObject({ mode: "next_business_day", days: 15, recess: null, extraDays: [] });
    const calc = { ...first.data.calc, minimumWageCents: 162_100, restitution: { ...first.data.calc.restitution, contractualBp: 1500, brokerageMode: "paga_a_terceiro", brokerageCents: 400_000 }, deadline: { ...first.data.calc.deadline, extraDays: [{ from: "2026-11-03", to: "2026-11-06", reason: "Semana da conciliação", kind: "suspensao" }] } };
    await updateContestationData(jsonRequest("PATCH", { data: { ...first.data, calc } }), ctx.env, ctx.user, caseId);
    await mcpSaveContestData(ctx.env, ctx.user, { caso_id: caseId, campos: { "processo.cnj": { valor: "1" } } });
    const after = await getContestationCaseData(ctx.env, caseId);
    expect(after.data.calc.minimumWageCents).toBe(162_100);
    expect(after.data.calc.restitution).toMatchObject({ contractualBp: 1500, brokerageMode: "paga_a_terceiro", brokerageCents: 400_000 });
    expect(after.data.calc.deadline.extraDays).toHaveLength(1);
    await expect(updateContestationData(jsonRequest("PATCH", { data: { ...first.data, calc: { ...calc, deadline: { ...calc.deadline, days: 0 } } } }), ctx.env, ctx.user, caseId)).rejects.toThrow(/Dias do prazo/);
    await expect(updateContestationData(jsonRequest("PATCH", { data: { ...first.data, calc: { ...calc, restitution: { ...calc.restitution, contractualBp: 20_000 } } } }), ctx.env, ctx.user, caseId)).rejects.toThrow(/Retenção contratual/);
  });

  it("a tela recusa valor inválido com o nome do campo", async () => {
    const ctx = setup();
    const { caseId } = await caseWithFile(ctx);
    await expect(updateContestationData(jsonRequest("PATCH", { data: { fields: { "contrato.data": { value: "31/12/2019" } } } }), ctx.env, ctx.user, caseId)).rejects.toThrow(/Data do contrato/);
  });

  it("apagar o caso remove arquivos e páginas do R2 e do banco, sem tocar nos casos da inicial", async () => {
    const ctx = setup();
    const { caseId } = await caseWithFile(ctx);
    ctx.sqlite.prepare("INSERT INTO initial_cases (id, title, created_by) VALUES ('i1', 'Outro agente', 'u1')").run();
    expect([...ctx.objects.keys()].some((key) => key.startsWith(`contest/${caseId}/`))).toBe(true);
    await deleteContestationCase(ctx.env, ctx.user, caseId);
    expect([...ctx.objects.keys()].some((key) => key.startsWith("contest/"))).toBe(false);
    expect(ctx.sqlite.prepare("SELECT COUNT(*) AS n FROM contest_cases").get()).toEqual({ n: 0 });
    expect(ctx.sqlite.prepare("SELECT COUNT(*) AS n FROM initial_cases").get()).toEqual({ n: 1 });
  });
});

describe("minuta: partes escritas pelo Claude", () => {
  async function conferido(ctx: ReturnType<typeof setup>) {
    const { caseId, fileId } = await caseWithFile(ctx);
    await mcpSaveContestData(ctx.env, ctx.user, { caso_id: caseId, campos: { "processo.rito": { valor: "comum" }, "partes.autor_nome": { valor: "Fulano de Tal", arquivo_id: fileId, pagina: 1 }, "citacao.data_ciencia": { valor: "2026-09-02" }, "financeiro.saldo_devedor": { valor: 40000 } } });
    return { caseId, fileId };
  }
  const secoes = (fileId: string) => ({ tempestividade: { texto: "O prazo vai de {{calc.prazo_inicio}} a {{calc.prazo_final}}.", fontes: [{ arquivo_id: fileId, pagina: 2 }, { arquivo_id: "arquivo-de-outro-caso", pagina: 1 }] }, sintese_fatos: { texto: "O autor {{partes.autor_nome}} alega X." } });

  it("só grava com os dados conferidos; valida variáveis, recusa R$ escrito à mão e guarda a origem", async () => {
    const { mcpMinutaData, mcpSaveMinuta } = await import("./contestation-agent");
    const ctx = setup();
    const { caseId, fileId } = await conferido(ctx);
    await expect(mcpSaveMinuta(ctx.env, ctx.user, { caso_id: caseId, secoes: secoes(fileId) })).rejects.toThrow(/ainda não foram conferidos/);
    await updateContestationData(jsonRequest("PATCH", { reviewed: true }), ctx.env, ctx.user, caseId);

    await expect(mcpSaveMinuta(ctx.env, ctx.user, { caso_id: caseId, secoes: { tempestividade: { texto: "Valor de R$ 50.000,00" } } })).rejects.toThrow(/valor em reais escrito à mão/);
    await expect(mcpSaveMinuta(ctx.env, ctx.user, { caso_id: caseId, secoes: { tempestividade: { texto: "Veja {{inventada.x}}" } } })).rejects.toThrow(/Variável desconhecida/);
    await expect(mcpSaveMinuta(ctx.env, ctx.user, { caso_id: caseId, secoes: { introducao: { texto: "x" } } })).rejects.toThrow(/Parte desconhecida/);
    await expect(mcpSaveMinuta(ctx.env, ctx.user, { caso_id: caseId, secoes: {} })).rejects.toThrow(/pelo menos uma parte/);

    const saved = await mcpSaveMinuta(ctx.env, ctx.user, { caso_id: caseId, secoes: secoes(fileId) }) as { partes_gravadas: string[]; partes_ainda_sem_texto: string[] };
    expect(saved.partes_gravadas).toEqual(["tempestividade", "sintese_fatos"]);
    expect(saved.partes_ainda_sem_texto).toContain("conclusao_pedidos");
    const after = await getContestationCaseData(ctx.env, caseId);
    expect(after.data.draft.claude.tempestividade.sources).toEqual([{ fileId, fileName: "inicial.pdf", page: 2 }]); // origem de arquivo de outro caso é descartada
    expect(after.data.draft.claude.sintese_fatos.text).toContain("{{partes.autor_nome}}");

    // O Claude lê os dados: valores formatados, cálculo do sistema e regras; nada de R$ escrito por ele.
    const read = await mcpMinutaData(ctx.env, { caso_id: caseId }) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(read.dados_conferidos_por_advogado).toBe(true);
    expect(read.campos["partes.autor_nome"].valor).toBe("Fulano de Tal");
    expect(read.campos["financeiro.saldo_devedor"].valor).toBe("R$ 40.000,00");
    expect(read.valores_calculados_pelo_sistema["calc.prazo_final"].valor).toBe("24/09/2026");
    expect(read.partes_para_escrever.find((item: { id: string }) => item.id === "tempestividade").ja_escrita).toBe(true);
    expect(read.regras.join(" ")).toMatch(/\{\{variável\}\}/);
  });

  it("a tela edita e revisa a minuta, mas não consegue apagar nem trocar o que o Claude escreveu", async () => {
    const { mcpSaveMinuta } = await import("./contestation-agent");
    const ctx = setup();
    const { caseId, fileId } = await conferido(ctx);
    await updateContestationData(jsonRequest("PATCH", { reviewed: true }), ctx.env, ctx.user, caseId);
    await mcpSaveMinuta(ctx.env, ctx.user, { caso_id: caseId, secoes: secoes(fileId) });
    const base = await getContestationCaseData(ctx.env, caseId);
    // A tela manda um estado antigo/adulterado das partes do Claude: o servidor mantém o que o Claude gravou.
    const sent = { ...base.data, draft: { ...base.data.draft, claude: {}, edits: { sintese_fatos: "Versão editada pelo advogado." } } };
    const after = await (await updateContestationData(jsonRequest("PATCH", { data: sent }), ctx.env, ctx.user, caseId)).json() as Awaited<ReturnType<typeof getContestationCaseData>>;
    expect(Object.keys(after.data.draft.claude)).toEqual(["tempestividade", "sintese_fatos"]);
    expect(after.data.draft.edits).toEqual({ sintese_fatos: "Versão editada pelo advogado." });
    expect(after.reviewedAt).toBeTruthy(); // mexer só na minuta não reabre a conferência dos dados

    const reviewed = await (await updateContestationData(jsonRequest("PATCH", { draftReviewed: true }), ctx.env, ctx.user, caseId)).json() as Awaited<ReturnType<typeof getContestationCaseData>>;
    expect(reviewed.data.draft.reviewedBy).toBe("Ana");
    expect(reviewed.data.draft.reviewedAt).toBeTruthy();
    // Editou de novo: a revisão da minuta cai.
    const edited = await (await updateContestationData(jsonRequest("PATCH", { data: { ...reviewed.data, draft: { ...reviewed.data.draft, edits: { sintese_fatos: "Outra edição." } } } }), ctx.env, ctx.user, caseId)).json() as Awaited<ReturnType<typeof getContestationCaseData>>;
    expect(edited.data.draft.reviewedAt).toBeNull();
    // O Claude regrava uma parte editada pelo advogado: a edição fica e é avisada.
    const again = await mcpSaveMinuta(ctx.env, ctx.user, { caso_id: caseId, secoes: { sintese_fatos: { texto: "Novo texto do Claude." } } }) as { partes_com_edicao_do_advogado_mantida: string[] };
    expect(again.partes_com_edicao_do_advogado_mantida).toEqual(["sintese_fatos"]);
  });
});
