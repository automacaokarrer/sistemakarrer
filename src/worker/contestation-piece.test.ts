import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { getContestationCaseData } from "./contestation-agent";
import { PIECE_RULES, approvePiece, mcpClosePiece, mcpPieceInstructions, mcpReadModel, mcpSavePiece, mcpSavePiecePart, saveContestModel, validatePiece } from "./contestation-piece";
import { CONTESTATION_INSTRUCTIONS, CONTESTATION_TOOLS } from "./mcp";
import { mcpTools } from "./mcp-tools";
import type { AppEnv, SessionUser } from "./types";

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
  return { sqlite, env, user: { id: "u", role: "admin" } as SessionUser };
}
const section = (titulo: string, texto: string) => ({ titulo, texto });
const full = [section("Endereçamento", "Ao juízo."), section("1. Dos fatos", "Fatos."), section("2. Dos pedidos", "Requer a improcedência.")];

describe("peça inteira", () => {
  it("recusa lacunas e peça incompleta; aceita a peça completa", () => {
    for (const text of ["Valor de [PREENCHER: valor].", "Em {{citacao.data}}.", "Total de R$ ____ ."]) expect(() => validatePiece({ secoes: [...full, section("X", text)] })).toThrow(/lacuna/);
    expect(() => validatePiece({ secoes: full.slice(0, 2) })).toThrow(/peça inteira/);
    expect(validatePiece({ secoes: full, pontos_a_conferir: ["Data de juntada não consta."] })).toMatchObject({ points: ["Data de juntada não consta."] });
  });

  it("guarda o modelo, entrega em partes ao Claude e grava a peça no caso", async () => {
    const { sqlite, env, user } = setup();
    const request = new Request("https://crm.test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "Modelo A", text: "tese ".repeat(12_000) }) });
    await saveContestModel(request, env, user);
    const instructions = await mcpPieceInstructions(env) as { modelos: Array<{ modelo_id: string; partes: number }>; regras: string[] };
    expect(instructions.modelos[0].partes).toBe(2);
    expect(await mcpReadModel(env, { modelo_id: instructions.modelos[0].modelo_id, parte: 2 })).toMatchObject({ parte: 2, proxima_parte: null });
    sqlite.prepare("INSERT INTO contest_cases (id, title, created_by) VALUES ('c', 'Caso', 'u')").run();
    await mcpSavePiece(env, user, { caso_id: "c", secoes: full, pontos_a_conferir: [] });
    expect((await getContestationCaseData(env, "c")).piece?.sections).toHaveLength(3);
    await approvePiece(env, { id: "u", name: "Dra. Teste" } as SessionUser, "c");
    expect((await getContestationCaseData(env, "c")).piece?.approvedBy).toBe("Dra. Teste");
    await mcpSavePiece(env, user, { caso_id: "c", secoes: full, pontos_a_conferir: [] }); // nova geração zera a aprovação
    expect((await getContestationCaseData(env, "c")).piece?.approvedBy).toBeUndefined();
    for (const tool of ["contestacao_instrucoes", "contestacao_ler_modelo", "contestacao_salvar_peca"]) {
      expect(CONTESTATION_TOOLS).toContain(tool);
      expect(mcpTools.some((item) => item.name === tool)).toBe(true);
    }
  });
});

describe("contestação escrita em partes", () => {
  function setup() {
    const sqlite = new DatabaseSync(":memory:");
    for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
    sqlite.exec("PRAGMA foreign_keys = OFF");
    const wrap = (sql: string, values: unknown[]) => ({ first: async () => sqlite.prepare(sql).get(...values as []) ?? null, all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }), run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }) });
    const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) } } as unknown as AppEnv;
    sqlite.prepare("INSERT INTO contest_cases (id, title, created_by) VALUES ('c1', 'Caso', 'u')").run();
    return { sqlite, env, user: { id: "u", name: "Claude", role: "admin", permissions: {} } as unknown as SessionUser };
  }
  const part = (key: string, titulo: string) => ({ caso_id: "c1", parte: key, secoes: [{ titulo, texto: "Parágrafo com conteúdo suficiente para valer como seção da peça." }] });

  it("junta as partes na ordem da peça, não na ordem em que chegaram", async () => {
    const { env, user } = setup();
    // chegam fora de ordem, como aconteceria com partes escritas ao mesmo tempo
    await mcpSavePiecePart(env, user, { ...part("merito", "5. DO MÉRITO"), pontos_a_conferir: ["conferir cálculo"] });
    await mcpSavePiecePart(env, user, part("conclusao", "6. DA CONCLUSÃO"));
    await mcpSavePiecePart(env, user, part("abertura", "1. DA TEMPESTIVIDADE"));
    await mcpSavePiecePart(env, user, part("proposta", "2. PROPOSTA DE ACORDO"));
    await mcpSavePiecePart(env, user, part("preliminares", "4. DAS PRELIMINARES"));
    const answer = await mcpClosePiece(env, user, { caso_id: "c1", modelo_usado: "caminho-das-aguas.md" }) as Record<string, unknown>;
    expect(answer.secoes).toBe(5);
    const saved = await getPiece(env, "c1");
    // a numeração é refeita no fechamento: os blocos chegam numerados a partir de 1 por quem os escreveu
    expect(saved.sections.map((section) => section.titulo)).toEqual(["1. DA TEMPESTIVIDADE", "2. PROPOSTA DE ACORDO", "3. DAS PRELIMINARES", "4. DO MÉRITO", "5. DA CONCLUSÃO"]);
    expect(saved.points).toEqual(["conferir cálculo"]);
    expect(saved.model).toBe("caminho-das-aguas.md");
  });

  it("regravar a mesma parte substitui, não duplica", async () => {
    const { env, user } = setup();
    await mcpSavePiecePart(env, user, part("abertura", "Primeira tentativa"));
    await mcpSavePiecePart(env, user, part("abertura", "Versão corrigida"));
    await mcpSavePiecePart(env, user, part("merito", "5. DO MÉRITO"));
    await mcpSavePiecePart(env, user, part("proposta", "2. PROPOSTA"));
    await mcpSavePiecePart(env, user, part("conclusao", "6. DOS PEDIDOS"));
    await mcpClosePiece(env, user, { caso_id: "c1" });
    const saved = await getPiece(env, "c1");
    expect(saved.sections.map((section) => section.titulo)).toEqual(["Versão corrigida", "1. PROPOSTA", "2. DO MÉRITO", "3. DOS PEDIDOS"]);
  });

  it("recusa parte desconhecida, lacuna por preencher e fechamento sem partes", async () => {
    const { env, user } = setup();
    await expect(mcpSavePiecePart(env, user, part("fecho", "x"))).rejects.toThrow(/Parte inválida/);
    await expect(mcpSavePiecePart(env, user, { caso_id: "c1", parte: "abertura", secoes: [{ titulo: "x", texto: "Valor de R$ [preencher] a restituir." }] })).rejects.toThrow(/lacuna/i);
    await expect(mcpClosePiece(env, user, { caso_id: "c1" })).rejects.toThrow(/Nenhuma parte gravada/);
  });

  it("guarda as partes depois de fechar: fechar de novo reconstrói a mesma peça, não a destrói", async () => {
    const { sqlite, env, user } = setup();
    for (const key of ["abertura", "merito", "conclusao"]) await mcpSavePiecePart(env, user, part(key, key));
    await mcpClosePiece(env, user, { caso_id: "c1" });
    const primeira = await getPiece(env, "c1");
    // as partes continuam lá: apagá-las tornava o fechamento destrutivo
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM contest_piece_parts").get()).toEqual({ n: 3 });
    // repetir a chamada (a ferramenta se anuncia idempotente) devolve a MESMA peça, em vez de "nenhuma parte gravada"
    await mcpClosePiece(env, user, { caso_id: "c1" });
    expect(await getPiece(env, "c1")).toEqual(primeira);
    // corrigir um bloco e fechar de novo refaz a peça INTEIRA, não só o bloco corrigido
    await mcpSavePiecePart(env, user, part("merito", "mérito revisado"));
    await mcpClosePiece(env, user, { caso_id: "c1" });
    const terceira = await getPiece(env, "c1");
    expect(terceira.sections).toHaveLength(3);
    expect(terceira.sections.map((section) => section.titulo)).toContain("mérito revisado");
  });

  it("recusa fechar sem as partes obrigatórias e diz quais faltam", async () => {
    const { env, user } = setup();
    await mcpSavePiecePart(env, user, part("abertura", "1. DA TEMPESTIVIDADE"));
    await mcpSavePiecePart(env, user, part("proposta", "2. PROPOSTA DE ACORDO"));
    // sem mérito e sem pedidos não é contestação: antes isso era publicado como "pronta"
    await expect(mcpClosePiece(env, user, { caso_id: "c1" })).rejects.toThrow(/Faltam partes obrigatórias.*merito.*conclusao/s);
    await mcpSavePiecePart(env, user, part("merito", "3. DO MÉRITO"));
    await expect(mcpClosePiece(env, user, { caso_id: "c1" })).rejects.toThrow(/conclusao/);
    await mcpSavePiecePart(env, user, part("conclusao", "4. DOS PEDIDOS"));
    await expect(mcpClosePiece(env, user, { caso_id: "c1" })).resolves.toBeTruthy();
  });

  it("gravar a peça inteira apaga as partes soltas, para um fechamento posterior não sobrescrevê-la", async () => {
    const { sqlite, env, user } = setup();
    await mcpSavePiecePart(env, user, part("abertura", "1. DA TEMPESTIVIDADE"));
    await mcpSavePiecePart(env, user, part("proposta", "2. PROPOSTA DE ACORDO"));
    await mcpSavePiece(env, user, { caso_id: "c1", secoes: [{ titulo: "1. DA TEMPESTIVIDADE", texto: "a" }, { titulo: "2. DO MÉRITO", texto: "b" }, { titulo: "3. DOS PEDIDOS", texto: "c" }] });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM contest_piece_parts").get()).toEqual({ n: 0 });
    await expect(mcpClosePiece(env, user, { caso_id: "c1" })).rejects.toThrow(/Nenhuma parte gravada/);
    expect((await getPiece(env, "c1")).sections).toHaveLength(3); // a peça inteira continua lá
  });
});

async function getPiece(env: AppEnv, caseId: string) {
  const row = await env.DB.prepare("SELECT piece_json AS json FROM contest_cases WHERE id = ?1").bind(caseId).first<{ json: string }>();
  return JSON.parse(row!.json) as import("../shared/piece").Piece;
}

describe("ordem da proposta de acordo na peça", () => {
  const s = (titulo: string) => ({ titulo, texto: "Texto com tamanho suficiente para valer como seção da peça." });

  it("move a proposta para depois da tempestividade e refaz a numeração", () => {
    // foi o que o agente entregou no teste real de 18/12: a proposta saiu como 3.1, dentro das preliminares
    const piece = validatePiece({ secoes: [
      s(""), s("1. DA TEMPESTIVIDADE"), s("2. DA BREVE SÍNTESE DOS FATOS"), s("3. DAS PRELIMINARES"),
      s("3.1 PROPOSTA DE ACORDO"), s("3.2 DA IMPUGNAÇÃO À GRATUIDADE"), s("4. DO MÉRITO"), s("4.1 DA REALIDADE DOS FATOS"),
    ] });
    expect(piece.sections.map((item) => item.titulo)).toEqual([
      "", "1. DA TEMPESTIVIDADE", "2. PROPOSTA DE ACORDO", "3. DA BREVE SÍNTESE DOS FATOS",
      "4. DAS PRELIMINARES", "4.1 DA IMPUGNAÇÃO À GRATUIDADE", "5. DO MÉRITO", "5.1 DA REALIDADE DOS FATOS",
    ]);
  });

  it("não mexe quando a proposta já está no lugar certo", () => {
    const titulos = ["1. DA TEMPESTIVIDADE", "2. PROPOSTA DE ACORDO", "3. DA BREVE SÍNTESE", "4. DO MÉRITO"];
    const piece = validatePiece({ secoes: titulos.map(s) });
    expect(piece.sections.map((item) => item.titulo)).toEqual(titulos);
  });

  it("não inventa numeração em título que não tinha, e aceita peça sem proposta", () => {
    const piece = validatePiece({ secoes: [s(""), s("1. DA TEMPESTIVIDADE"), s("2. DA SÍNTESE"), s("")] });
    expect(piece.sections.map((item) => item.titulo)).toEqual(["", "1. DA TEMPESTIVIDADE", "2. DA SÍNTESE", ""]);
  });
});

/**
 * O paralelismo ficou travado um dia inteiro porque havia DUAS fontes de método e elas discordavam: a skill
 * (upload da conta, que só muda por upload manual) proibia as ferramentas de gravação em partes, enquanto
 * PIECE_RULES mandava escrever em paralelo. Como o conector dizia "siga a skill", a skill vencia.
 * Estes testes prendem a regra: o método oficial é o que o sistema publica, e ele não pode voltar a proibir
 * a gravação em partes nem a mandar gravar a peça inteira por padrão.
 */
describe("o método oficial do agente de contestação", () => {
  it("manda chamar contestacao_instrucoes e diz que ele vence a skill", () => {
    expect(CONTESTATION_INSTRUCTIONS).toContain("contestacao_instrucoes");
    expect(CONTESTATION_INSTRUCTIONS).toMatch(/vale mais|se as duas discordarem/i);
    expect(CONTESTATION_INSTRUCTIONS).toContain("contestacao-karrer");
  });

  it("põe a escrita em partes como padrão e a peça inteira só como exceção", () => {
    expect(CONTESTATION_INSTRUCTIONS).toContain("contestacao_salvar_parte");
    expect(CONTESTATION_INSTRUCTIONS).toContain("contestacao_fechar_peca");
    // a peça inteira continua existindo, mas só quando não dá para paralelizar
    expect(CONTESTATION_INSTRUCTIONS).toMatch(/contestacao_salvar_peca apenas quando|só quando não for possível/i);
  });

  it("nunca mais proíbe as ferramentas de gravação em partes", () => {
    const proibicao = /não use as demais ferramentas de gravação/i;
    expect(CONTESTATION_INSTRUCTIONS).not.toMatch(proibicao);
    expect(PIECE_RULES.join(" ")).not.toMatch(proibicao);
  });

  it("PIECE_RULES segue mandando escrever em paralelo e fechar a peça no fim", () => {
    const texto = PIECE_RULES.join(" ");
    expect(texto).toContain("EM PARTES, E AO MESMO TEMPO");
    expect(texto).toContain("contestacao_salvar_parte");
    expect(texto).toContain("contestacao_fechar_peca");
    // as cinco partes que contestacao_salvar_parte aceita precisam estar nomeadas no método
    for (const parte of ["abertura", "proposta", "preliminares", "merito", "conclusao"]) expect(texto).toContain(parte);
  });
});
