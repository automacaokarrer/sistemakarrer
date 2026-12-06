import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { getContestationCaseData } from "./contestation-agent";
import { approvePiece, mcpPieceInstructions, mcpReadModel, mcpSavePiece, saveContestModel, validatePiece } from "./contestation-piece";
import { CONTESTATION_TOOLS } from "./mcp";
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
