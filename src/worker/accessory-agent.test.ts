import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ANALYSIS_RULES, mcpAccessorySearch, mcpAccessoryReadFile, mcpAccessoryRecordUsage, mcpAccessorySaveData, mcpAccessorySubmissions } from "./accessory-agent";
import { ASSESSORIA_INSTRUCTIONS, ASSESSORIA_TOOLS } from "./mcp";
import { mcpTools } from "./mcp-tools";
import type { AppEnv, SessionUser } from "./types";

const user = { id: "u", name: "Agente", role: "admin", permissions: {} } as unknown as SessionUser;

function setup() {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  }
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const objects = new Map<string, Uint8Array>();
  const wrap = (sql: string, values: unknown[]) => ({
    query: sql, values,
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const env = {
    APP_BASE_URL: "https://crmkarrer.com.br",
    API_HUB_ENCRYPTION_KEY: "chave-de-teste-com-tamanho-suficiente-123",
    MEDIA_SIGNING_SECRET: "segredo-de-teste-com-tamanho-suficiente",
    DB: {
      prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }),
      batch: async (statements: Array<{ query: string; values: unknown[] }>) => {
        for (const statement of statements) sqlite.prepare(statement.query).run(...statement.values as []);
      },
    },
    MEDIA: {
      put: async (key: string, value: ArrayBuffer) => { objects.set(key, new Uint8Array(value)); },
      get: async (key: string) => { const bytes = objects.get(key); return bytes ? { arrayBuffer: async () => bytes.buffer } : null; },
    },
  } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u', 'Agente', 'a@a.test', 'h', 's')").run();
  sqlite.prepare("INSERT INTO accessory_companies (id, legal_name, cnpj, created_by) VALUES ('emp', 'DNA Empreendimentos', '00000000000191', 'u')").run();
  sqlite.prepare("INSERT INTO accessory_client_links (id, company_id, token_hash, status, expires_at, created_by) VALUES ('link', 'emp', 'h', 'active', '2099-12-31T23:59:59.999Z', 'u')").run();
  sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, company_id, status, idempotency_key, client_message) VALUES ('env1', 'link', 'emp', 'received', 'i1', 'Segue a documentação')").run();
  sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, sha256, status) VALUES ('img', 'env1', 'k-img', 'ar.jpg', 'image/jpeg', 10, 'h1', 'stored')").run();
  sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, sha256, status) VALUES ('pdf', 'env1', 'k-pdf', 'peticao.pdf', 'application/pdf', 20, 'h2', 'stored')").run();
  sqlite.prepare("INSERT INTO accessory_analysis_runs (id, submission_id, status) VALUES ('run1', 'env1', 'running')").run();
  return { sqlite, env, objects };
}

describe("conector do agente da Assessoria", () => {
  it("lista o envio pendente com os arquivos e some da lista depois de analisado", async () => {
    const { sqlite, env } = setup();
    const antes = await mcpAccessorySubmissions(env, {}) as { total: number; envios: Array<{ envio_id: string; cliente: string; arquivos: unknown[] }> };
    expect(antes.total).toBe(1);
    expect(antes.envios[0]).toMatchObject({ envio_id: "env1", cliente: "DNA Empreendimentos" });
    expect(antes.envios[0].arquivos).toHaveLength(2);
    // depois de gravar dados, o envio deixa de aparecer como pendente
    sqlite.prepare("INSERT INTO accessory_process_cards (id, submission_id, company_id) VALUES ('card', 'env1', 'emp')").run();
    sqlite.prepare("INSERT INTO accessory_extracted_fields (id, card_id, field_key, raw_value) VALUES ('f', 'card', 'parte_nome', 'Fulano')").run();
    expect((await mcpAccessorySubmissions(env, {}) as { total: number }).total).toBe(0);
    expect((await mcpAccessorySubmissions(env, { apenas_pendentes: false }) as { total: number }).total).toBe(1);
  });

  it("entrega imagem no bloco e PDF pelas páginas preparadas, sem link nenhum", async () => {
    const { sqlite, env } = setup();
    await env.MEDIA.put("k-img", new Uint8Array([0xff, 0xd8, 0xff, 0x01]).buffer);
    const imagem = await mcpAccessoryReadFile(env, { envio_id: "env1", arquivo_id: "img" });
    expect(imagem.summary).toMatchObject({ entregue_como: "imagem" });
    expect(imagem.blocks.some((block) => block.type === "image" && block.mimeType === "image/jpeg")).toBe(true);

    // PDF preparado: duas páginas, uma com texto e imagem, outra só com texto
    sqlite.prepare("UPDATE accessory_submission_files SET pages = 2, pages_ready = 1 WHERE id = 'pdf'").run();
    sqlite.prepare("INSERT INTO accessory_submission_pages (file_id, page_number, text, image_key) VALUES ('pdf', 1, 'MANDADO DE CITACAO', 'k-p1')").run();
    sqlite.prepare("INSERT INTO accessory_submission_pages (file_id, page_number, text, image_key) VALUES ('pdf', 2, 'segunda pagina', NULL)").run();
    await env.MEDIA.put("k-p1", new Uint8Array([0xff, 0xd8, 0xff, 0x02]).buffer);
    const pdf = await mcpAccessoryReadFile(env, { envio_id: "env1", arquivo_id: "pdf" });
    expect(pdf.summary).toMatchObject({ entregue_como: "paginas", total_de_paginas: 2, paginas_entregues: [1, 2], proxima_pagina: null });
    expect(JSON.stringify(pdf.summary)).not.toMatch(/http/); // nada de link: a sandbox da nuvem não alcança o domínio
    expect(pdf.blocks.filter((block) => block.type === "image")).toHaveLength(1);
    expect(pdf.blocks.some((block) => block.type === "text" && block.text.includes("MANDADO DE CITACAO"))).toBe(true);
    expect(pdf.blocks.some((block) => block.type === "text" && block.text.includes("sem texto extraível"))).toBe(false);
  });

  it("avisa quando o PDF ainda não foi preparado, em vez de entregar vazio", async () => {
    const { env } = setup();
    await expect(mcpAccessoryReadFile(env, { envio_id: "env1", arquivo_id: "pdf" })).rejects.toThrow(/ainda não foi preparado/);
  });

  it("avisa quando o arquivo não está mais no armazenamento, em vez de entregar vazio", async () => {
    const { env } = setup();
    await expect(mcpAccessoryReadFile(env, { envio_id: "env1", arquivo_id: "img" })).rejects.toThrow(/não está mais no armazenamento/);
  });

  it("grava os dados, cria o card e separa por processo", async () => {
    const { sqlite, env } = setup();
    const primeiro = await mcpAccessorySaveData(env, user, {
      envio_id: "env1", arquivo_id: "img", numero_do_processo: "0032316-95.2026.8.04.0001",
      dados: { parte_nome: "Fulano de Tal", cpf_cnpj: "123.456.789-00", tipo_documento: "AR", valor: "1234.56" },
      pontos_a_conferir: ["Carimbo ilegível na segunda via"],
    }) as { card_id: string; campos_gravados: number };
    expect(primeiro.campos_gravados).toBe(4);
    // documento de OUTRO processo no mesmo envio vira card separado
    const segundo = await mcpAccessorySaveData(env, user, {
      envio_id: "env1", arquivo_id: "pdf", numero_do_processo: "0042316-95.2026.8.04.0001",
      dados: { parte_nome: "Fulano de Tal", process_title: "Ação de cobrança" },
    }) as { card_id: string };
    expect(segundo.card_id).not.toBe(primeiro.card_id);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_process_cards").get()).toEqual({ n: 2 });
    // o dado é gravado como veio, sem normalizar
    expect(sqlite.prepare("SELECT raw_value FROM accessory_extracted_fields WHERE card_id = ? AND field_key = 'cpf_cnpj'").get(primeiro.card_id))
      .toEqual({ raw_value: "123.456.789-00" });
    // os pontos a conferir chegam ao card
    expect(sqlite.prepare("SELECT raw_value FROM accessory_extracted_fields WHERE field_key = 'validacao_alertas'").get())
      .toEqual({ raw_value: "Carimbo ilegível na segunda via" });
    // o arquivo fica vinculado ao card e a análise contabiliza
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_card_files").get()).toEqual({ n: 2 });
    expect(sqlite.prepare("SELECT files_analyzed AS n FROM accessory_analysis_runs WHERE id = 'run1'").get()).toEqual({ n: 2 });
  });

  it("recusa gravação sem dado nenhum, para não criar card vazio", async () => {
    const { env } = setup();
    await expect(mcpAccessorySaveData(env, user, { envio_id: "env1", arquivo_id: "img", dados: {} }))
      .rejects.toThrow(/Nenhum dado informado/);
  });

  it("ignora campo que não existe e número de processo inválido", async () => {
    const { sqlite, env } = setup();
    await mcpAccessorySaveData(env, user, {
      envio_id: "env1", arquivo_id: "img", numero_do_processo: "123",
      dados: { parte_nome: "Fulano", campo_inventado: "lixo" },
    });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_extracted_fields").get()).toEqual({ n: 1 });
    expect(sqlite.prepare("SELECT normalized_cnj FROM accessory_process_cards").get()).toEqual({ normalized_cnj: null });
  });

  it("registra o consumo medido e encerra a análise", async () => {
    const { sqlite, env } = setup();
    const answer = await mcpAccessoryRecordUsage(env, user, {
      envio_id: "env1", modelo: "claude-opus-5-5", entrada: 100, cache_gravado: 1_000, cache_lido: 50_000, saida: 2_000,
    }) as { custo_usd: string };
    // preços padrão, em centavos de dólar por milhão: 400 entrada, 500 cache gravado, 20 cache lido, 2000 saída
    // 100×400 + 1.000×500 + 50.000×20 + 2.000×2.000 = 5.540.000 centavos/milhão = 55.400 micro-dólares
    expect(Number(answer.custo_usd)).toBeCloseTo(0.0554, 4);
    expect(sqlite.prepare("SELECT status, model, cache_read_tokens AS lido FROM accessory_analysis_runs WHERE id = 'run1'").get())
      .toMatchObject({ status: "completed", model: "claude-opus-5-5", lido: 50_000 });
  });

  it("o método oficial e o catálogo de ferramentas batem entre si", () => {
    // as 4 ferramentas do escopo existem no catálogo
    for (const name of ASSESSORIA_TOOLS) expect(mcpTools.some((tool) => tool.name === name)).toBe(true);
    // o conector manda chamar cada uma delas e declara precedência sobre a skill
    for (const name of ASSESSORIA_TOOLS) expect(ASSESSORIA_INSTRUCTIONS).toContain(name);
    expect(ASSESSORIA_INSTRUCTIONS).toMatch(/vale este conector/i);
    expect(ASSESSORIA_INSTRUCTIONS).toMatch(/NUNCA invente/i);
    // e as regras longas cobrem o que não pode faltar
    // o método cita as ferramentas de trabalho; não precisa citar a que entrega o próprio método
    const texto = ANALYSIS_RULES.join(" ");
    for (const name of ASSESSORIA_TOOLS.filter((item) => item !== "assessoria_instrucoes")) expect(texto).toContain(name);
    expect(texto).toMatch(/NUNCA invente dado/);
  });
});

/**
 * Decisões do responsável no teste com documento real (18/12/2026): trazer TODOS os dados e arquivar no Drive pelo
 * nome da cliente da empresa, dentro da pasta dela, para a Dra. Karine conferir.
 */
describe("precisão e arquivamento", () => {
  it("grava também prazo, decisão, juiz, multa e as datas do mandado", async () => {
    const { sqlite, env } = setup();
    await mcpAccessorySaveData(env, user, {
      envio_id: "env1", arquivo_id: "pdf", numero_do_processo: "0133476-85.2025.8.04.1000",
      dados: {
        parte_nome: "Rebeca Torres Evangelista", contraparte_nome: "Paraíso dos Lagos Empreendimentos SPE Ltda",
        classe_processual: "Procedimento Comum Cível", tipo_documento: "Mandado de Citação e Intimação",
        prazo: "15 dias para responder, contados da juntada do mandado", prazo_dias: "15",
        decisao: "Tutela de urgência deferida parcialmente para suspender a cobrança",
        juiz: "Suzi Irlanda Araújo Granja da Silva", multa: "R$ 3.000,00 por dia, limite de 10 cobranças",
        data_documento: "05/11/2026", data_recebimento: "30/11/2026",
      },
    }) as { campos_gravados: number };
    const gravados = sqlite.prepare("SELECT field_key AS k FROM accessory_extracted_fields ORDER BY field_key").all() as Array<{ k: string }>;
    const chaves = gravados.map((row) => row.k);
    for (const esperado of ["prazo", "prazo_dias", "decisao", "juiz", "multa", "data_documento", "data_recebimento", "classe_processual"]) {
      expect(chaves).toContain(esperado);
    }
    // a data escrita à mão é a que faz o prazo correr: precisa chegar como veio
    expect(sqlite.prepare("SELECT raw_value AS v FROM accessory_extracted_fields WHERE field_key = 'data_recebimento'").get()).toEqual({ v: "30/11/2026" });
  });

  it("quem é quem: a cliente da empresa vira a pasta do Drive, não a empresa", async () => {
    const { env } = setup();
    const answer = await mcpAccessorySaveData(env, user, {
      envio_id: "env1", arquivo_id: "img",
      dados: { parte_nome: "Rebeca Torres Evangelista", contraparte_nome: "DNA Empreendimentos Imobiliários" },
    }) as { drive: string };
    // sem Drive configurado no teste, a resposta diz que tentará de novo — o que importa é que tentou com a cliente
    expect(answer.drive).not.toMatch(/Sem identificação/);
    // e a regra de quem é quem está escrita no método, para o agente não inverter
    expect(ANALYSIS_RULES.join(" ")).toMatch(/parte_nome. é SEMPRE a pessoa física cliente da empresa/);
    expect(ANALYSIS_RULES.join(" ")).toMatch(/contraparte_nome. é a empresa/);
  });

  it("sem o nome da cliente, avisa que o documento fica em 'Sem identificação'", async () => {
    const { env } = setup();
    const answer = await mcpAccessorySaveData(env, user, {
      envio_id: "env1", arquivo_id: "img", dados: { tipo_documento: "AR" },
    }) as { drive: string };
    expect(answer.drive).toMatch(/Sem identificação/);
  });
});

/**
 * Um envio traz documentos de CLIENTES e PROCESSOS diferentes. A regra antiga reaproveitava "qualquer card sem
 * processo" e, com dois documentos sem CNJ legível, o segundo cliente apagava os dados do primeiro.
 */
describe("um card por cliente e por processo", () => {
  it("dois documentos SEM processo e de clientes diferentes viram cards diferentes", async () => {
    const { sqlite, env } = setup();
    // o card vazio que nasce com o envio
    sqlite.prepare("INSERT INTO accessory_process_cards (id, submission_id, company_id, title) VALUES ('vazio', 'env1', 'emp', 'Documentos de DNA')").run();
    const um = await mcpAccessorySaveData(env, user, { envio_id: "env1", arquivo_id: "img", dados: { parte_nome: "Rebeca Torres" } }) as { card_id: string };
    const dois = await mcpAccessorySaveData(env, user, { envio_id: "env1", arquivo_id: "pdf", dados: { parte_nome: "Sergio da Silva" } }) as { card_id: string };
    expect(um.card_id).toBe("vazio");          // adotou o card vazio do envio
    expect(dois.card_id).not.toBe(um.card_id); // cliente diferente, card diferente
    // e os dados de cada um continuam intactos
    expect(sqlite.prepare("SELECT raw_value AS v FROM accessory_extracted_fields WHERE card_id = ? AND field_key='parte_nome'").get(um.card_id)).toEqual({ v: "Rebeca Torres" });
    expect(sqlite.prepare("SELECT raw_value AS v FROM accessory_extracted_fields WHERE card_id = ? AND field_key='parte_nome'").get(dois.card_id)).toEqual({ v: "Sergio da Silva" });
  });

  it("dois documentos do MESMO cliente sem processo ficam no mesmo card", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO accessory_submission_files (id, submission_id, storage_key, original_name, mime_type, file_size, sha256, status) VALUES ('img2', 'env1', 'k-img2', 'rg.jpg', 'image/jpeg', 10, 'h3', 'stored')").run();
    const um = await mcpAccessorySaveData(env, user, { envio_id: "env1", arquivo_id: "img", dados: { parte_nome: "Rebeca Torres", tipo_documento: "RG" } }) as { card_id: string };
    const dois = await mcpAccessorySaveData(env, user, { envio_id: "env1", arquivo_id: "img2", dados: { parte_nome: "REBECA TORRES", tipo_documento: "Comprovante" } }) as { card_id: string };
    expect(dois.card_id).toBe(um.card_id); // mesmo cliente, mesmo card (maiúscula/minúscula não separa)
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_process_cards").get()).toEqual({ n: 1 });
  });

  it("dois processos diferentes do mesmo cliente viram cards diferentes", async () => {
    const { sqlite, env } = setup();
    const um = await mcpAccessorySaveData(env, user, { envio_id: "env1", arquivo_id: "img", numero_do_processo: "0032316-95.2026.8.04.0001", dados: { parte_nome: "Rebeca Torres" } }) as { card_id: string };
    const dois = await mcpAccessorySaveData(env, user, { envio_id: "env1", arquivo_id: "pdf", numero_do_processo: "0042316-95.2026.8.04.0001", dados: { parte_nome: "Rebeca Torres" } }) as { card_id: string };
    expect(dois.card_id).not.toBe(um.card_id);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_process_cards").get()).toEqual({ n: 2 });
  });

  it("duas folhas do MESMO processo ficam no mesmo card", async () => {
    const { sqlite, env } = setup();
    const um = await mcpAccessorySaveData(env, user, { envio_id: "env1", arquivo_id: "img", numero_do_processo: "0032316-95.2026.8.04.0001", dados: { parte_nome: "Rebeca Torres" } }) as { card_id: string };
    const dois = await mcpAccessorySaveData(env, user, { envio_id: "env1", arquivo_id: "pdf", numero_do_processo: "00323169520268040001", dados: { tipo_documento: "AR" } }) as { card_id: string };
    expect(dois.card_id).toBe(um.card_id); // mesmo CNJ, com ou sem pontuação
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_process_cards").get()).toEqual({ n: 1 });
  });
});

/** Um AR pode trazer vários processos: cada um vira seu card, e o arquivo fica vinculado a todos eles. */
describe("um arquivo com vários processos", () => {
  it("vira um card por processo, com o mesmo arquivo vinculado aos dois", async () => {
    const { sqlite, env } = setup();
    const um = await mcpAccessorySaveData(env, user, {
      envio_id: "env1", arquivo_id: "pdf", numero_do_processo: "0032316-95.2026.8.04.0001",
      dados: { parte_nome: "Rebeca Torres", tipo_documento: "AR" },
    }) as { card_id: string };
    const dois = await mcpAccessorySaveData(env, user, {
      envio_id: "env1", arquivo_id: "pdf", numero_do_processo: "0042316-95.2026.8.04.0001",
      dados: { parte_nome: "Sergio da Silva", tipo_documento: "AR" },
    }) as { card_id: string };
    expect(dois.card_id).not.toBe(um.card_id);
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_process_cards").get()).toEqual({ n: 2 });
    // o MESMO arquivo aparece nos dois cards
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_card_files WHERE file_id = 'pdf'").get()).toEqual({ n: 2 });
    // e cada card ficou com a sua parte
    expect(sqlite.prepare("SELECT raw_value AS v FROM accessory_extracted_fields WHERE card_id = ? AND field_key='parte_nome'").get(um.card_id)).toEqual({ v: "Rebeca Torres" });
    expect(sqlite.prepare("SELECT raw_value AS v FROM accessory_extracted_fields WHERE card_id = ? AND field_key='parte_nome'").get(dois.card_id)).toEqual({ v: "Sergio da Silva" });
  });

  it("o método manda chamar uma vez por PROCESSO, não por arquivo", () => {
    expect(ANALYSIS_RULES.join(" ")).toMatch(/UMA vez PARA CADA PROCESSO/);
    expect(ANALYSIS_RULES.join(" ")).toMatch(/vinculado a todos os cards/);
  });
});

/**
 * O agente tem de juntar documento no card que JÁ EXISTE, inclusive de envio anterior — era o furo que o
 * responsável apontou: "vem a documentação daquele cliente, ele tem que colocar tudo no card certo".
 */
describe("documento de processo que já existe", () => {
  it("junta no card de outro envio e faz o card voltar a aparecer na lista", async () => {
    const { sqlite, env } = setup();
    // um envio ANTERIOR, com o processo já cadastrado pela advogada (sai da lista)
    sqlite.prepare("INSERT INTO accessory_submissions (id, link_id, company_id, status, idempotency_key) VALUES ('antigo', 'link', 'emp', 'registered_and_moved', 'i-antigo')").run();
    sqlite.prepare("INSERT INTO accessory_process_cards (id, submission_id, company_id, status, normalized_cnj, process_id, title) VALUES ('card-antigo', 'antigo', 'emp', 'registered_and_moved', '00323169520268040001', 'proc-1', 'Caso antigo')").run();
    // agora chega documento novo do MESMO processo, em envio novo
    const answer = await mcpAccessorySaveData(env, user, {
      envio_id: "env1", arquivo_id: "img", numero_do_processo: "0032316-95.2026.8.04.0001",
      dados: { tipo_documento: "AR", prazo: "15 dias" },
    }) as { card_id: string; card_ja_existia: string | null };
    expect(answer.card_id).toBe("card-antigo");          // juntou no card certo
    expect(answer.card_ja_existia).toMatch(/envio anterior/);
    // e o card volta a aparecer, senão a intimação nova ficaria invisível
    expect(sqlite.prepare("SELECT needs_attention AS n FROM accessory_process_cards WHERE id = 'card-antigo'").get()).toEqual({ n: 1 });
    expect(sqlite.prepare("SELECT COUNT(*) AS n FROM accessory_card_files WHERE card_id = 'card-antigo'").get()).toEqual({ n: 1 });
  });

  it("a procura encontra o card pelo número e pelo nome do cliente", async () => {
    const { sqlite, env } = setup();
    sqlite.prepare("INSERT INTO accessory_process_cards (id, submission_id, company_id, normalized_cnj, title) VALUES ('c1', 'env1', 'emp', '00323169520268040001', 'Caso')").run();
    sqlite.prepare("INSERT INTO accessory_extracted_fields (id, card_id, field_key, raw_value) VALUES ('f1', 'c1', 'parte_nome', 'Rebeca Torres Evangelista')").run();
    const porNumero = await mcpAccessorySearch(env, { numero_do_processo: "0032316-95.2026.8.04.0001" }) as { cards_da_assessoria: unknown[] };
    expect(porNumero.cards_da_assessoria).toHaveLength(1);
    const porNome = await mcpAccessorySearch(env, { nome: "rebeca" }) as { cards_da_assessoria: Array<{ cliente: string }> };
    expect(porNome.cards_da_assessoria[0].cliente).toBe("Rebeca Torres Evangelista");
    await expect(mcpAccessorySearch(env, {})).rejects.toThrow(/numero_do_processo ou o nome/);
  });

  it("o método manda procurar antes de gravar", () => {
    expect(ANALYSIS_RULES.join(" ")).toMatch(/ANTES de gravar, chame assessoria_procurar/);
  });
});
