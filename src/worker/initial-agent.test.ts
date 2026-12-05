import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { createInitialCase, deleteInitialCase, getInitialCaseData, mcpInitialCases, mcpReadInitialFile, mcpSaveInitialPetitions, setInitialCaseStatus, updateInitialPetition, uploadInitialFile, uploadInitialPage } from "./initial-agent";
import { formatBRL, integerInWords, moneyWithWords, normalizePetitionData, reaisInWords } from "./initial-petition-data";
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

const petition = (over: Record<string, unknown> = {}) => ({
  comarca: "Santa Cecília/SC",
  produto: "Seguro Prestamista",
  autora: { nome: "IZAURA GONÇALVES DOS SANTOS", cpf: "114.113.479-94", rg: "7265089 SSP/SC", sexo: "F", estado_civil: "Solteira", profissao: "Atendente", endereco: "Rua Vicente Alves da Silva, 23 Fundos", bairro: "Marcliano Fernandes", cep: "89540-000", cidade: "Santa Cecília", uf: "sc" },
  banco: { razao_social: "FACTA FINANCEIRA S.A.", tipo_sociedade: "Sociedade Anônima Fechada", cnpj: "15.581.638/0001-30", endereco: "Rua dos Andradas, n° 1409" },
  contratos: [{ numero_contrato: "267786880000", numero_proposta: "122988625", valor_do_seguro: 95.13, arquivo_id: "f1", pagina: 1, recorte_do_quadro: { x: 0.1, y: 0.2, largura: 0.8, altura: 0.4 }, destaque_da_linha: { x: 0.1, y: 0.3, largura: 0.5, altura: 0.03 } }],
  ...over,
});

describe("valores por extenso e moeda", () => {
  it("segue o estilo das petições", () => {
    expect(moneyWithWords(9513)).toBe("R$ 95,13 (noventa e cinco reais, e treze centavos)");
    expect(moneyWithWords(21168)).toBe("R$ 211,68 (duzentos e onze reais, e sessenta e oito centavos)");
    expect(moneyWithWords(2021168)).toBe("R$ 20.211,68 (vinte mil, duzentos e onze reais, e sessenta e oito centavos)");
    expect(moneyWithWords(2019026)).toBe("R$ 20.190,26 (vinte mil, cento e noventa reais, e vinte e seis centavos)");
    expect(moneyWithWords(2000000)).toBe("R$ 20.000,00 (vinte mil reais)");
    expect(reaisInWords(100)).toBe("um real");
    expect(reaisInWords(1)).toBe("um centavo");
    expect([integerInWords(100), integerInWords(1000), integerInWords(1100), integerInWords(2500), integerInWords(1_000_000), integerInWords(1_001_000), integerInWords(115)]).toEqual(["cem", "mil", "mil e cem", "dois mil e quinhentos", "um milhão", "um milhão e mil", "cento e quinze"]);
    expect(formatBRL(123456789)).toBe("R$ 1.234.567,89");
  });
});

describe("dados da petição", () => {
  it("normaliza e valida", () => {
    const ok = normalizePetitionData({ court: "santa cecília/sc", author: { name: "A", cpf: "1", street: "Rua", city: "X", state: "sc" }, bank: { name: "B", cnpj: "2" }, contracts: [{ contractNumber: "9", insuranceCents: 100 }] });
    expect(ok.court).toBe("SANTA CECÍLIA/SC");
    expect(ok.author.state).toBe("SC");
    expect(ok.product).toBe("Seguro Prestamista");
    expect(() => normalizePetitionData({ court: "X/SC", author: { name: "A", cpf: "1", street: "Rua", city: "X", state: "SC" }, bank: { name: "B", cnpj: "2" }, contracts: [] })).toThrow(/ao menos um contrato/);
    expect(() => normalizePetitionData({ court: "X/SC", author: { name: "A", cpf: "1", street: "Rua", city: "X", state: "SC" }, bank: { name: "B", cnpj: "2" }, contracts: [{ contractNumber: "9", insuranceCents: 0 }] })).toThrow(/valor do seguro/);
    expect(() => normalizePetitionData({ court: "X/SC", author: { name: "", cpf: "1", street: "Rua", city: "X", state: "SC" }, bank: { name: "B", cnpj: "2" }, contracts: [{ contractNumber: "9", insuranceCents: 5 }] })).toThrow(/Nome/);
  });
});

describe("agente de petição inicial: caso, arquivos e leitura pelo conector", () => {
  async function caseWithContract(ctx: ReturnType<typeof setup>) {
    const created = await (await createInitialCase(jsonRequest("POST", { title: "Izaura Gonçalves" }), ctx.env, ctx.user)).json() as { id: string };
    const file = await (await uploadInitialFile(new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/pdf", "Content-Length": "4" }, body: new Uint8Array([37, 80, 68, 70]) }), ctx.env, ctx.user, created.id, new URL("https://crm.test/x?filename=contrato.pdf&pages=2"))).json() as { id: string };
    for (const page of [1, 2]) {
      const form = new FormData();
      form.set("text", `Texto da página ${page}`);
      if (page === 1) form.set("image", new Blob([new Uint8Array([255, 216, 255, 217])], { type: "image/jpeg" }), "p.jpg");
      await uploadInitialPage(new Request("https://crm.test/x", { method: "POST", body: form }), ctx.env, created.id, file.id, page);
    }
    return { caseId: created.id, fileId: file.id };
  }

  it("só pede a leitura com documentos; arquivos e páginas ficam guardados", async () => {
    const ctx = setup();
    const created = await (await createInitialCase(jsonRequest("POST", { title: "Maria" }), ctx.env, ctx.user)).json() as { id: string };
    await expect(setInitialCaseStatus(jsonRequest("PATCH", { status: "awaiting_read" }), ctx.env, ctx.user, created.id)).rejects.toThrow(/ao menos um documento/);
    const { caseId, fileId } = await caseWithContract(ctx);
    const data = await getInitialCaseData(ctx.env, caseId);
    expect(data.files).toHaveLength(1);
    expect(data.files[0]).toMatchObject({ id: fileId, pages: 2, readPages: 2 });
    expect(ctx.objects.has(`initial/${caseId}/${fileId}/original`)).toBe(true);
    expect(ctx.objects.has(`initial/${caseId}/${fileId}/p1.jpg`)).toBe(true);
    await expect(uploadInitialPage(new Request("https://crm.test/x", { method: "POST", body: new FormData() }), ctx.env, caseId, fileId, 3)).rejects.toThrow(/fora do intervalo/);
    await expect(uploadInitialFile(new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "text/html", "Content-Length": "3" }, body: "abc" }), ctx.env, ctx.user, caseId, new URL("https://crm.test/x?filename=a.html"))).rejects.toThrow(/Envie PDF, Word/);
  });

  it("o conector lista pendentes, lê páginas com imagem e salva uma petição por banco", async () => {
    const ctx = setup();
    const { caseId, fileId } = await caseWithContract(ctx);
    expect(((await mcpInitialCases(ctx.env, {})) as { total: number }).total).toBe(0); // rascunho ainda não é pendente
    await setInitialCaseStatus(jsonRequest("PATCH", { status: "awaiting_read" }), ctx.env, ctx.user, caseId);
    const pending = await mcpInitialCases(ctx.env, {}) as { casos: Array<{ caso_id: string; arquivos: Array<{ id: string }> }> };
    expect(pending.casos[0]).toMatchObject({ caso_id: caseId });
    expect(pending.casos[0].arquivos[0].id).toBe(fileId);

    const read = await mcpReadInitialFile(ctx.env, { caso_id: caseId, arquivo_id: fileId, pagina_inicial: 1, quantidade: 2 });
    expect(read.summary).toMatchObject({ total_de_paginas: 2, paginas_entregues: [1, 2], proxima_pagina: null });
    expect(read.blocks.map((block) => block.type)).toEqual(["text", "image", "text"]); // página 2 não tem imagem
    expect(read.blocks[1].mimeType).toBe("image/jpeg");
    expect(typeof read.blocks[1].data).toBe("string");

    const saved = await mcpSaveInitialPetitions(ctx.env, ctx.user, { caso_id: caseId, peticoes: [petition({ contratos: [petition().contratos[0], { numero_contrato: "555", valor_do_seguro: 10.5, arquivo_id: fileId, pagina: 2 }] })] }) as { peticoes_salvas: number };
    expect(saved.peticoes_salvas).toBe(1);
    const data = await getInitialCaseData(ctx.env, caseId);
    expect(data.status).toBe("read");
    expect(data.petitions).toHaveLength(1);
    expect(data.petitions[0].data.contracts.map((contract) => contract.insuranceCents)).toEqual([9513, 1050]);
    expect(data.petitions[0].data.author.state).toBe("SC");
    expect(data.petitions[0].causeValueCents).toBeNull(); // valor da causa é do advogado

    // Dois contratos do MESMO banco em petições separadas: erro orientando a juntar.
    await expect(mcpSaveInitialPetitions(ctx.env, ctx.user, { caso_id: caseId, peticoes: [petition(), petition()] })).rejects.toThrow(/banco diferente/);
    // Outro banco = outra petição.
    const other = petition({ banco: { razao_social: "BANCO PAN S.A.", cnpj: "59.285.411/0001-13" } });
    await mcpSaveInitialPetitions(ctx.env, ctx.user, { caso_id: caseId, peticoes: [petition(), other] });
    expect((await getInitialCaseData(ctx.env, caseId)).petitions.map((row) => row.bankName)).toEqual(["FACTA FINANCEIRA S.A.", "BANCO PAN S.A."]);
  });

  it("o advogado edita, define o valor da causa e marca como revisada; nova leitura não sobrescreve a revisada", async () => {
    const ctx = setup();
    const { caseId } = await caseWithContract(ctx);
    await mcpSaveInitialPetitions(ctx.env, ctx.user, { caso_id: caseId, peticoes: [petition()] });
    const first = (await getInitialCaseData(ctx.env, caseId)).petitions[0];
    await expect(updateInitialPetition(jsonRequest("PATCH", { causeValueCents: -5 }), ctx.env, ctx.user, caseId, first.id)).rejects.toThrow(/Valor da causa/);
    const edited = { ...first.data, author: { ...first.data.author, profession: "Professora" } };
    const after = await (await updateInitialPetition(jsonRequest("PATCH", { data: edited, causeValueCents: 2019026, reviewed: true }), ctx.env, ctx.user, caseId, first.id)).json() as Awaited<ReturnType<typeof getInitialCaseData>>;
    expect(after.petitions[0]).toMatchObject({ causeValueCents: 2019026, reviewed: true });
    expect(after.petitions[0].data.author.profession).toBe("Professora");
    const again = await mcpSaveInitialPetitions(ctx.env, ctx.user, { caso_id: caseId, peticoes: [petition({ autora: { ...petition().autora, profissao: "Outra" } })] }) as { peticoes_salvas: number; ignoradas_por_ja_revisadas: string[] };
    expect(again.peticoes_salvas).toBe(0);
    expect(again.ignoradas_por_ja_revisadas).toEqual(["FACTA FINANCEIRA S.A."]);
    expect((await getInitialCaseData(ctx.env, caseId)).petitions[0].data.author.profession).toBe("Professora");
  });

  it("apagar o caso remove arquivos, páginas e petições", async () => {
    const ctx = setup();
    const { caseId } = await caseWithContract(ctx);
    await mcpSaveInitialPetitions(ctx.env, ctx.user, { caso_id: caseId, peticoes: [petition()] });
    await deleteInitialCase(ctx.env, ctx.user, caseId);
    expect(ctx.objects.size).toBe(0);
    for (const table of ["initial_cases", "initial_case_files", "initial_case_pages", "initial_petitions"]) expect(ctx.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
  });
});
