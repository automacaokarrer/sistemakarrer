import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it, vi } from "vitest";
import { extractSubmission } from "./accessory-extract";
import type { AppEnv } from "./types";

function cnjWithValidDigits(): string {
  let rest = 0;
  for (const c of "0001234" + "2020" + "804" + "0001" + "00") rest = (rest * 10 + Number(c)) % 97;
  return "0001234-" + String(98 - rest).padStart(2, "0") + ".2020.8.04.0001";
}

function buildEnv(sqlite: DatabaseSync): AppEnv {
  const prepare = (query: string) => ({
    bind: (...values: unknown[]) => ({
      query, values,
      first: async () => sqlite.prepare(query).get(...values as []) ?? null,
      all: async () => ({ results: sqlite.prepare(query).all(...values as []) }),
      run: async () => ({ meta: { changes: Number(sqlite.prepare(query).run(...values as []).changes) } }),
    }),
  });
  return {
    OPENAI_API_KEY: "test-key",
    DB: {
      prepare,
      batch: async (statements: Array<{ query: string; values: unknown[] }>) => { for (const s of statements) sqlite.prepare(s.query).run(...s.values as []); },
    },
    MEDIA: { get: async () => ({ arrayBuffer: async () => new TextEncoder().encode("%PDF-1.4 teste").buffer }) },
  } as unknown as AppEnv;
}

function seed(sqlite: DatabaseSync) {
  for (const migration of ["0001_initial.sql", "0023_calendar_tasks.sql", "0025_judicial_publications.sql", "0026_process_management.sql", "0056_api_hub.sql", "0061_accessory_intake_foundation.sql", "0062_accessory_companies.sql"]) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", migration), "utf8"));
  }
  sqlite.exec("PRAGMA foreign_keys = OFF");
  sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, contact_id, status, idempotency_key) VALUES ('sub-1', 'link-1', 'contact-1', 'received', 'k1')").run();
  sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, status) VALUES ('file-1', 'sub-1', 'k/file-1', 'guia.pdf', 'application/pdf', 10, 'stored')").run();
}

function openAiReply(payload: Record<string, unknown>, usage = { prompt_tokens: 1000, completion_tokens: 200 }) {
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(payload) } }], usage }), { status: 200, headers: { "content-type": "application/json" } });
}

afterEach(() => vi.unstubAllGlobals());

describe("extração da Assessoria com validação", () => {
  it("faz a segunda passada quando o CNJ lido é inválido, grava o corrigido e registra o custo", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      seed(sqlite);
      const good = cnjWithValidDigits();
      const bodies: Array<Record<string, unknown>> = [];
      const replies = [
        openAiReply({ tipoDocumento: "guia_recurso", cnjNumber: "0001234-00.2020.8.04.0001", cnjConfianca: "high", parte: { nome: "Maria", cpfCnpj: "11144477735" }, parteConfianca: "high", valor: 100, valorConfianca: "high" }),
        openAiReply({ tipoDocumento: "guia_recurso", cnjNumber: good, cnjConfianca: "high", parte: { nome: "Maria", cpfCnpj: "11144477735" }, parteConfianca: "high", valor: 100, valorConfianca: "high" }),
      ];
      vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return replies.shift()!; }));
      const result = await extractSubmission(buildEnv(sqlite), "sub-1");
      expect(result).toEqual({ cards: 1, files: 1 });
      expect(bodies).toHaveLength(2);
      expect(bodies[0]).toMatchObject({ model: "gpt-4.1", temperature: 0 });
      expect(JSON.stringify(bodies[1])).toContain("VERIFICAÇÃO");
      const cnj = sqlite.prepare("SELECT raw_value AS v, confidence AS c FROM accessory_extracted_fields WHERE field_key = 'cnj_number'").get() as { v: string; c: string };
      expect(cnj).toEqual({ v: good, c: "high" });
      expect(sqlite.prepare("SELECT 1 FROM accessory_extracted_fields WHERE field_key = 'validacao_alertas'").get()).toBeUndefined();
      const event = sqlite.prepare("SELECT detail FROM api_hub_events WHERE detail LIKE 'Extração concluída%'").get() as { detail: string };
      expect(event.detail).toContain("2 chamada(s)");
      expect(event.detail).toContain("2000 tokens de entrada");
      expect(event.detail).toMatch(/custo estimado US\$ 0\.0\d+/);
    } finally { sqlite.close(); }
  });

  it("não gasta segunda chamada quando tudo valida com confiança alta", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      seed(sqlite);
      const fetchMock = vi.fn(async () => openAiReply({ tipoDocumento: "boleto", cnjNumber: cnjWithValidDigits(), cnjConfianca: "high", parte: { nome: "Maria", cpfCnpj: "11144477735" }, parteConfianca: "high", contraparte: { nome: "Banco", cpfCnpj: null }, contraparteConfianca: "high", valor: 50, valorConfianca: "high" }));
      vi.stubGlobal("fetch", fetchMock);
      await extractSubmission(buildEnv(sqlite), "sub-1");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally { sqlite.close(); }
  });

  it("grava alerta para o revisor quando o CPF continua inválido após a verificação", async () => {
    const sqlite = new DatabaseSync(":memory:");
    try {
      seed(sqlite);
      const bad = { tipoDocumento: "contrato", cnjNumber: null, parte: { nome: "Maria", cpfCnpj: "11144477736" }, parteConfianca: "high" };
      vi.stubGlobal("fetch", vi.fn(async () => openAiReply(bad)));
      await extractSubmission(buildEnv(sqlite), "sub-1");
      const alerts = sqlite.prepare("SELECT raw_value AS v FROM accessory_extracted_fields WHERE field_key = 'validacao_alertas'").get() as { v: string };
      expect(alerts.v).toContain("cpf_cnpj");
      expect(sqlite.prepare("SELECT confidence AS c FROM accessory_extracted_fields WHERE field_key = 'cpf_cnpj'").get()).toEqual({ c: "low" });
    } finally { sqlite.close(); }
  });
});

describe("mensagem de falha da IA", () => {
  it("traduz crédito esgotado, chave inválida e chave ausente", async () => {
    const { friendlyAiError } = await import("./accessory-extract");
    expect(friendlyAiError(new Error('OpenAI respondeu 429: {"error":{"message":"You have no credits remaining."}}'))).toBe("a conta da OpenAI está sem crédito.");
    expect(friendlyAiError(new Error("OpenAI respondeu 401: invalid_api_key"))).toBe("a chave da OpenAI é inválida.");
    expect(friendlyAiError(new Error("OPENAI_API_KEY não configurada."))).toBe("a chave da OpenAI não está configurada.");
    expect(friendlyAiError(new Error("timeout"))).toBe("timeout");
  });
});
