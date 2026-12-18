import { mcpRecordUsage } from "./generation-cost";
import { mcpPieceInstructions, mcpReadModel, mcpSavePiece , mcpSavePiecePart, mcpClosePiece} from "./contestation-piece";
// Ferramentas que o Claude/Codex enxergam pelo MCP. Versão 1: SOMENTE LEITURA + envio do relatório diário para a Dra. Kariny.
// Nenhuma ferramenta altera intimações, processos, tarefas ou conversas, e nenhuma envia mensagem a clientes.

import { getApiHubSecret } from "./api-hub-secrets";
import { ANALYSIS_FIELDS, ANALYSIS_RULES, mcpAccessorySearch, mcpAccessoryReadFile, mcpAccessoryRecordUsage, mcpAccessorySaveData, mcpAccessorySubmissions } from "./accessory-agent";
import { mcpInitialCases, mcpReadInitialFile, mcpSaveInitialPetitions } from "./initial-agent";
import { mcpContestCases, mcpMinutaData, mcpReadContestFile, mcpSaveContestData, mcpSaveMinuta } from "./contestation-agent";
import { CLAUDE_SECTION_IDS } from "./contestation-draft";
import { mcpListTheses, mcpSaveThesis } from "./contestation-theses";
import { THESIS_CATALOG } from "./contestation-strategy";
import { DOC_TYPES, FIELD_DEFS } from "./contestation-data";
import { HttpError } from "./http";
import {
  computeDeadlineDates, createPublicationTask, criminalConditionSql, djenQueryByCnj, extractDeadline, findDeadlineRule, heuristicAnalysis, manausDate, processSuggestionsFor, publicationUrgencyLevel, suggestDeadlineFromAnalysis, mapPublication, normalizeCnj, publicationColumns, scopeWhere, type PublicationRow,
} from "./publications";
import { audit } from "./repository";
import { postTeamNotice } from "./team-chat";
import { actTypeLabel, bodyAfterHeader, cutSignature, decodeHtmlEntities, detectActType, extractProcessSection, isSigiloso } from "./intimacao-analysis";
import { sha256Hex, type McpPrincipal } from "./mcp-oauth";
import type { AppEnv, SessionUser } from "./types";
import { sendTextDetailed } from "./zapi";
import { commercialNumbers } from "./client-phases";
import { callOfficeTool, officeTools } from "./mcp-office-tools";

const MAX_FETCH = 300;
const MAX_TEXT_IN_LIST = 2_500;
const MAX_TEXT_FULL = 20_000;
const COMPACT_TEXT_CHARS = 300;
const MAX_READ_MANY = 10;
const MAX_REPORT_CHARS = 12_000;
const REPORT_PART_CHARS = 3_400;
const MAX_REPORTS_PER_USER_PER_DAY = 5;

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const mcpTools: McpToolDefinition[] = [
  {
    name: "intimacoes_do_dia",
    title: "Intimações do dia",
    description: "Lista as intimações recebidas numa data (padrão: hoje, fuso de Manaus), ordenadas da mais urgente para a menos urgente, em formato COMPACTO: resumo, prazos, urgência e um trecho curto do texto (o teor completo está em ler_intimacao; passe incluir_texto=true para trazer mais texto na lista). Retorna também os totais do dia. Use 'pagina' quando houver mais de uma página. Campos úteis de cada item: tipo_do_ato (ata_de_sessao, sentenca, acordao, decisao_monocratica, despacho, ato_ordinatorio, sigilo, intimacao); resumo (o_que_aconteceu e determinacao já pulam o cabeçalho do tribunal e vão ao dispositivo); trecho_do_processo (em atas de sessão: relator, partes, decisão e votação SÓ do processo da intimação); cliente e cliente_polo (ativo/passivo só quando o cadastro permite afirmar; senão null); processo_titulo e processo_codigo; prazo.sugestao_por_regra (sugestão por regra configurada, NÃO validada); sigiloso (teor indisponível); ocorrencias e ids_duplicados (mesma intimação repetida agrupada); sugestao_de_vinculo (processos possíveis quando não há vínculo).",
    inputSchema: {
      type: "object",
      properties: {
        data: { type: "string", description: "Data AAAA-MM-DD. Padrão: hoje em Manaus." },
        apenas_nao_lidas: { type: "boolean", description: "Só as ainda não lidas no CRM." },
        somente_criminais: { type: "boolean" },
        limite: { type: "integer", minimum: 1, maximum: 30, description: "Itens por página (padrão 15)." },
        pagina: { type: "integer", minimum: 1, description: "Página (padrão 1)." },
        incluir_texto: { type: "boolean", description: "true = traz mais texto de cada item na lista (padrão false: só um trecho curto)." },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "buscar_intimacoes",
    title: "Buscar intimações",
    description: "Busca intimações por número CNJ, trecho do texto/nome da parte e/ou período. Ordena por urgência. Mesmo formato compacto de intimacoes_do_dia (incluir_texto=true para mais texto). Campos úteis de cada item: tipo_do_ato (ata_de_sessao, sentenca, acordao, decisao_monocratica, despacho, ato_ordinatorio, sigilo, intimacao); resumo (o_que_aconteceu e determinacao já pulam o cabeçalho do tribunal e vão ao dispositivo); trecho_do_processo (em atas de sessão: relator, partes, decisão e votação SÓ do processo da intimação); cliente e cliente_polo (ativo/passivo só quando o cadastro permite afirmar; senão null); processo_titulo e processo_codigo; prazo.sugestao_por_regra (sugestão por regra configurada, NÃO validada); sigiloso (teor indisponível); ocorrencias e ids_duplicados (mesma intimação repetida agrupada); sugestao_de_vinculo (processos possíveis quando não há vínculo).",
    inputSchema: {
      type: "object",
      properties: {
        cnj: { type: "string", description: "Número do processo (com ou sem máscara)." },
        texto: { type: "string", description: "Trecho do teor ou nome de parte (mín. 3 letras)." },
        de: { type: "string", description: "Data inicial AAAA-MM-DD." },
        ate: { type: "string", description: "Data final AAAA-MM-DD." },
        apenas_nao_lidas: { type: "boolean" },
        somente_criminais: { type: "boolean" },
        sem_processo_vinculado: { type: "boolean", description: "Só as que ainda não foram ligadas a um processo cadastrado." },
        limite: { type: "integer", minimum: 1, maximum: 30 },
        pagina: { type: "integer", minimum: 1 },
        incluir_texto: { type: "boolean" },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "ler_intimacao",
    title: "Ler intimação completa",
    description: "Devolve uma intimação com o teor, resumo, todos os prazos e o processo vinculado. Textos longos (atas) vêm em partes: use texto_proximo_offset como 'offset' na chamada seguinte até ele vir null; texto_tamanho_total mostra o tamanho todo." + " Campos úteis de cada item: tipo_do_ato (ata_de_sessao, sentenca, acordao, decisao_monocratica, despacho, ato_ordinatorio, sigilo, intimacao); resumo (o_que_aconteceu e determinacao já pulam o cabeçalho do tribunal e vão ao dispositivo); trecho_do_processo (em atas de sessão: relator, partes, decisão e votação SÓ do processo da intimação); cliente e cliente_polo (ativo/passivo só quando o cadastro permite afirmar; senão null); processo_titulo e processo_codigo; prazo.sugestao_por_regra (sugestão por regra configurada, NÃO validada); sigiloso (teor indisponível); ocorrencias e ids_duplicados (mesma intimação repetida agrupada); sugestao_de_vinculo (processos possíveis quando não há vínculo).",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "ID da intimação (campo 'id' das listas)." }, offset: { type: "integer", minimum: 0, description: "Posição inicial do texto (padrão 0)." }, limite_de_caracteres: { type: "integer", minimum: 500, maximum: 60000, description: "Tamanho do trecho (padrão 20000)." } }, required: ["id"], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "ler_intimacoes",
    title: "Ler várias intimações",
    description: "Igual a ler_intimacao, para uma lista de ids (até 10 por chamada; cada texto vem limitado a 8.000 caracteres por padrão — use ler_intimacao com offset para ler o restante de uma específica).",
    inputSchema: { type: "object", properties: { ids: { type: "array", minItems: 1, maxItems: 10, items: { type: "string" } }, limite_de_caracteres: { type: "integer", minimum: 500, maximum: 20000 } }, required: ["ids"], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "consultar_processo",
    title: "Consultar processo",
    description: "Procura processos cadastrados no CRM por número CNJ, código interno ou título/nome de parte (até 8 resultados).",
    inputSchema: { type: "object", properties: { busca: { type: "string", description: "CNJ, código interno (ex.: KRR-2026-...) ou nome." } }, required: ["busca"], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "calcular_prazo",
    title: "Calcular prazo pelas regras do sistema",
    description: "Calcula o prazo legal e as metas internas (crítica e ideal) com as MESMAS regras do CRM: contagem começa no próximo dia útil depois da publicação, com feriados. Use antes de sugerir um prazo, em vez de contar de cabeça.",
    inputSchema: {
      type: "object",
      properties: {
        data_publicacao: { type: "string", description: "Data da publicação AAAA-MM-DD." },
        dias: { type: "integer", minimum: 1, maximum: 365 },
        modalidade: { type: "string", enum: ["uteis", "corridos"] },
      },
      required: ["data_publicacao", "dias", "modalidade"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "consultar_djen_processo",
    title: "Consultar o processo no DJEN (ao vivo)",
    description: "Consulta direto no DJEN (Diário de Justiça Eletrônico) as comunicações de UM processo pelo CNJ, com o teor. Somente leitura: não grava nada no CRM. Útil para ver o histórico completo e a decisão do juiz quando o CRM ainda não tem tudo.",
    inputSchema: { type: "object", properties: { cnj: { type: "string", description: "Número CNJ (20 dígitos, com ou sem máscara)." }, limite: { type: "integer", minimum: 1, maximum: 30 } }, required: ["cnj"], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "numeros_comerciais",
    title: "Leads, contratos e funil",
    description: "Números comerciais do escritório num período (padrão: mês atual até hoje, Manaus), separados por TRÁFEGO (número principal de WhatsApp) e KARRER (demais números): leads novos, quantos deles já assinaram, contratos enviados e assinados (contam pela quantidade informada), lista de quem assinou (cliente, data, quantidade) e o funil atual por fase. Use para perguntas como 'quantos leads do tráfego fechamos?'. Somente leitura.",
    inputSchema: { type: "object", properties: { de: { type: "string", description: "AAAA-MM-DD" }, ate: { type: "string", description: "AAAA-MM-DD" }, origem: { type: "string", enum: ["trafego", "karrer", "todas"] } }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  ...officeTools,
  {
    name: "listar_equipe",
    title: "Listar a equipe",
    description: "Lista as pessoas ativas do escritório (id, nome, função) para escolher o responsável de cada tarefa.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "sugerir_prazo",
    title: "Sugerir o prazo da intimação (para validação da Dra. Kariny)",
    description: "EXIGE 'Permitir ações' ligado na conexão. Registra no CRM, como SUGESTÃO aguardando validação jurídica, o prazo que você encontrou lendo a decisão do juiz (dias e modalidade). O CRM calcula as datas pelas regras do sistema e cria as sugestões na Agenda. Não altera prazo já confirmado por advogado. Explique na 'justificativa' o que o juiz determinou.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID da intimação." },
        dias: { type: "integer", minimum: 1, maximum: 365 },
        modalidade: { type: "string", enum: ["uteis", "corridos"] },
        data_publicacao: { type: "string", description: "AAAA-MM-DD; padrão: data de publicação já registrada." },
        justificativa: { type: "string", maxLength: 1200, description: "O que o juiz decidiu e por que esse é o prazo." },
        trecho_do_texto: { type: "string", maxLength: 500, description: "Trecho literal da intimação que fundamenta o prazo." },
      },
      required: ["id", "dias", "modalidade", "justificativa"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "propor_distribuicao_de_tarefas",
    title: "Propor a distribuição de tarefas (prévia)",
    description: "EXIGE 'Permitir ações'. PASSO 1 da distribuição: grava um PLANO (nada é criado ainda) com as tarefas e os responsáveis e devolve o plano_id e a prévia. MOSTRE a prévia à Dra. Kariny e pergunte se ela autoriza. A intimação precisa ter processo vinculado. Use listar_equipe para escolher os responsáveis.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID da intimação (com processo vinculado)." },
        tarefas: {
          type: "array", minItems: 1, maxItems: 10,
          items: {
            type: "object",
            properties: {
              titulo: { type: "string", maxLength: 200 },
              descricao: { type: "string", maxLength: 1500 },
              responsavel: { type: "string", description: "ID ou nome (único) da pessoa da equipe." },
              prazo: { type: "string", description: "Data AAAA-MM-DD (opcional)." },
              prioridade: { type: "string", enum: ["baixa", "normal", "alta", "urgente"] },
            },
            required: ["titulo", "responsavel"],
            additionalProperties: false,
          },
        },
      },
      required: ["id", "tarefas"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "executar_distribuicao_de_tarefas",
    title: "Executar a distribuição de tarefas (após autorização)",
    description: "EXIGE 'Permitir ações'. PASSO 2: cria exatamente as tarefas do plano mostrado, vinculadas ao processo da intimação, e avisa cada responsável no chat interno. Só chame depois que a Dra. Kariny autorizar de forma explícita nesta conversa; passe autorizado_pela_dra_kariny=true somente nesse caso.",
    inputSchema: {
      type: "object",
      properties: { plano_id: { type: "string" }, autorizado_pela_dra_kariny: { type: "boolean", description: "true somente se a Dra. Kariny autorizou expressamente." } },
      required: ["plano_id", "autorizado_pela_dra_kariny"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "enviar_relatorio_whatsapp",
    title: "Enviar relatório à Dra. Kariny",
    description: "Envia por WhatsApp, à Dra. Kariny (único destinatário permitido), o relatório de intimações que você redigiu. O texto é dividido em partes automaticamente. Limite de 5 envios por dia por usuário. Use texto claro, sem tabelas, com *negrito* do WhatsApp.",
    inputSchema: {
      type: "object",
      properties: {
        texto: { type: "string", maxLength: MAX_REPORT_CHARS, description: "Corpo do relatório (até 12.000 caracteres)." },
        data: { type: "string", description: "Data de referência AAAA-MM-DD (padrão: hoje)." },
      },
      required: ["texto"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: "inicial_casos",
    title: "Casos de petição inicial",
    description: "Lista os casos da página Agentes → Inicial de venda casada com os documentos do cliente já enviados (por padrão só os que aguardam leitura). Cada caso traz caso_id, nome, situação e os arquivos (arquivo_id, nome, páginas). Use quando o usuário pedir 'gerar a inicial de <cliente>' ou 'processar as iniciais pendentes'. Depois leia cada arquivo com inicial_ler_arquivo e devolva os dados com inicial_salvar_dados.",
    inputSchema: { type: "object", properties: { apenas_pendentes: { type: "boolean", description: "true (padrão) = só os que aguardam leitura; false = todos os recentes." } }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "inicial_ler_arquivo",
    title: "Ler documento de um caso",
    description: "Lê as páginas de um documento do caso (RG/CNH, comprovante de residência, contrato do banco, extrato). Cada página vem com o TEXTO extraído e a IMAGEM da página. Com imagem leia até 6 páginas por chamada; só texto (incluir_imagem=false), até 20. Siga 'proxima_pagina' até acabar. Em fotos de documentos (RG/CNH) leia pela imagem. No contrato, localize o quadro 'Custo Efetivo Total' / resumo da operação com a linha do produto cobrado (ex.: Seguro Prestamista) e anote arquivo_id, a página e a posição do quadro.",
    inputSchema: {
      type: "object",
      properties: {
        caso_id: { type: "string" },
        arquivo_id: { type: "string" },
        pagina_inicial: { type: "integer", minimum: 1, description: "Primeira página a ler (padrão 1)." },
        quantidade: { type: "integer", minimum: 1, maximum: 20, description: "Quantas páginas (padrão 3). Com imagem, máximo 6; com incluir_imagem=false, até 20." },
        incluir_imagem: { type: "boolean", description: "false = só texto (mais leve), quando o texto já basta." },
      },
      required: ["caso_id", "arquivo_id"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "inicial_salvar_dados",
    title: "Salvar dados da petição inicial",
    description: "Grava os dados extraídos dos documentos para a petição inicial de venda casada. O sistema monta o PDF no papel timbrado do escritório: você NÃO redige a petição, só devolve dados. Regras: (1) UMA petição por banco (CNPJ); contratos do mesmo banco vão juntos em 'contratos' (pode haver 1, 2, 3 ou mais); contratos de outro banco viram outra petição; (2) 'comarca' é a cidade/UF do domicílio da autora, no formato 'SANTA CECÍLIA/SC'; (3) valor_do_seguro em reais (número, ex.: 95.13), exatamente como aparece no contrato na linha do produto; (4) recorte_do_quadro e destaque_da_linha em frações de 0 a 1 da página (x, y = canto superior esquerdo; largura, altura): o recorte cobre o quadro inteiro do resumo do contrato e o destaque só a linha do produto cobrado; informe arquivo_id e pagina do contrato; (5) NUNCA invente dado ausente nos documentos: use texto vazio e avise o usuário; (6) NÃO informe o valor da causa: o sistema calcula (seguro em dobro + dano moral) e o advogado ajusta na tela. Exige 'Permitir ações' ligado na conexão.",
    inputSchema: {
      type: "object",
      properties: {
        caso_id: { type: "string" },
        peticoes: {
          type: "array", minItems: 1, maxItems: 10,
          items: {
            type: "object",
            properties: {
              comarca: { type: "string", description: "Ex.: SANTA CECÍLIA/SC (cidade/UF do domicílio da autora)." },
              produto: { type: "string", description: "Nome do produto cobrado, como no contrato (ex.: Seguro Prestamista)." },
              autora: {
                type: "object",
                properties: {
                  nome: { type: "string" }, cpf: { type: "string" }, rg: { type: "string", description: "Número e órgão emissor, ex.: 7265089 SSP/SC." },
                  sexo: { type: "string", enum: ["F", "M"] }, estado_civil: { type: "string" }, profissao: { type: "string" },
                  endereco: { type: "string", description: "Logradouro e número (com complemento)." }, bairro: { type: "string" }, cep: { type: "string" }, cidade: { type: "string" }, uf: { type: "string" },
                },
                required: ["nome", "cpf", "endereco", "cidade", "uf"],
              },
              banco: {
                type: "object",
                properties: { razao_social: { type: "string" }, tipo_sociedade: { type: "string", description: "Ex.: Sociedade Anônima Fechada." }, cnpj: { type: "string" }, endereco: { type: "string" } },
                required: ["razao_social", "cnpj"],
              },
              contratos: {
                type: "array", minItems: 1, maxItems: 20,
                items: {
                  type: "object",
                  properties: {
                    numero_contrato: { type: "string" }, numero_proposta: { type: "string" }, valor_do_seguro: { type: "number", description: "Em reais. Ex.: 95.13" },
                    arquivo_id: { type: "string" }, pagina: { type: "integer", minimum: 1 },
                    recorte_do_quadro: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, largura: { type: "number" }, altura: { type: "number" } }, required: ["x", "y", "largura", "altura"] },
                    destaque_da_linha: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, largura: { type: "number" }, altura: { type: "number" } }, required: ["x", "y", "largura", "altura"] },
                  },
                  required: ["numero_contrato", "valor_do_seguro", "arquivo_id", "pagina"],
                },
              },
            },
            required: ["comarca", "autora", "banco", "contratos"],
          },
        },
      },
      required: ["caso_id", "peticoes"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "contestacao_casos",
    title: "Casos de contestação",
    description: "Lista os casos da página Agentes → Contestação e cálculo com os documentos do processo já enviados (por padrão só os que aguardam leitura). Cada caso traz caso_id, nome, situação e os arquivos (arquivo_id, nome, páginas, tipo). Use quando o usuário pedir 'ler os documentos da contestação de <caso>'. Depois leia cada arquivo com contestacao_ler_arquivo e devolva os dados com contestacao_salvar_dados.",
    inputSchema: { type: "object", properties: { apenas_pendentes: { type: "boolean", description: "true (padrão) = só os que aguardam leitura; false = todos os recentes." } }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "contestacao_ler_arquivo",
    title: "Ler documento de um caso de contestação",
    description: "Lê as páginas de um documento do processo (petição inicial, decisões, citação, contrato, relatório financeiro, notificações, conversas). Devolve o TEXTO de até 20 páginas por chamada; a IMAGEM vem automaticamente só nas páginas sem texto suficiente (digitalizadas), no máximo 6 por chamada. Siga proxima_pagina até o fim de cada arquivo. Use incluir_imagem=true quando precisar ver tabela, assinatura ou carimbo.",
    inputSchema: {
      type: "object",
      properties: {
        caso_id: { type: "string" },
        arquivo_id: { type: "string" },
        pagina_inicial: { type: "integer", minimum: 1, description: "Primeira página a ler (padrão 1)." },
        quantidade: { type: "integer", minimum: 1, maximum: 20, description: "Quantas páginas (padrão 20)." },
        incluir_imagem: { type: "boolean", description: "true = trazer a imagem mesmo havendo texto (máximo 6 páginas); false = nunca trazer imagem." },
      },
      required: ["caso_id", "arquivo_id"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "contestacao_salvar_dados",
    title: "Salvar dados extraídos da contestação",
    description: `Grava os dados extraídos dos documentos do processo para a contestação. Você NÃO redige a contestação nem faz conta: só devolve dados com a ORIGEM de cada um (arquivo_id e página). Regras: (1) dado que você não encontrou fica de fora (nunca invente; liste em 'pendencias'); (2) valores em reais como número (ex.: 3000.5), datas AAAA-MM-DD, enums exatamente como abaixo; (3) 'campos' é um objeto cuja chave é o nome do campo e o valor é {valor, arquivo_id, pagina}; (4) em 'documentos' classifique cada arquivo lido ('tipo': ${DOC_TYPES.map(([key]) => key).join(", ")}); (5) 'pedidos_do_autor' lista cada pedido da inicial com o valor, se houver; (6) 'fatos_alegados' é um resumo fiel, sem juízo de valor; (7) campos já corrigidos por uma pessoa não são sobrescritos e, depois que o advogado conferir, nada mais é gravado. Campos: ${FIELD_DEFS.map((field) => `${field.key} (${field.type}${field.options ? ": " + field.options.map(([key]) => key).join("|") : ""})`).join("; ")}.`,
    inputSchema: {
      type: "object",
      properties: {
        caso_id: { type: "string" },
        campos: { type: "object", description: "Chave = nome do campo (ex.: processo.cnj). Valor = {valor, arquivo_id, pagina}.", additionalProperties: { type: "object", properties: { valor: {}, arquivo_id: { type: "string" }, pagina: { type: "integer", minimum: 1 } }, required: ["valor"] } },
        pedidos_do_autor: { type: "array", maxItems: 60, items: { type: "object", properties: { texto: { type: "string" }, valor: { type: "number", description: "Em reais, se o pedido tiver valor." }, arquivo_id: { type: "string" }, pagina: { type: "integer", minimum: 1 } }, required: ["texto"] } },
        documentos: { type: "array", items: { type: "object", properties: { arquivo_id: { type: "string" }, tipo: { type: "string", enum: DOC_TYPES.map(([key]) => key) } }, required: ["arquivo_id", "tipo"] } },
        pendencias: { type: "array", maxItems: 80, items: { type: "string" }, description: "O que não foi possível extrair e por quê (ex.: 'relatório financeiro não enviado')." },
      },
      required: ["caso_id", "campos"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "contestacao_teses",
    title: "Biblioteca de teses da contestação",
    description: "Lista a biblioteca de teses da contestação (texto fixo aprovado pelo escritório) e o catálogo de blocos. Cada tese traz o status: 'revisada' (aprovada por advogado) ou 'rascunho'. Use com_texto=true para ler o texto. Só use e cite o que está na biblioteca: nunca cite lei, súmula, tema ou julgado de memória.",
    inputSchema: { type: "object", properties: { com_texto: { type: "boolean", description: "true = inclui o texto de cada tese (padrão: só o tamanho)." } }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "contestacao_salvar_tese",
    title: "Salvar rascunho de tese da contestação",
    description: "Grava um bloco da biblioteca de teses como RASCUNHO (nunca como revisado): quem aprova é o advogado, na página Agentes. Use para organizar em blocos o texto que o usuário forneceu (modelos do escritório). Não invente argumentos nem cite jurisprudência que não esteja no texto fornecido. Não copie dados de partes, valores ou números de processo: troque por variáveis {{campo}} (ex.: {{partes.cliente}}, {{contrato.numero}}). Se já existir tese para o mesmo bloco/rito/empreendimento, ela vira nova versão e perde a revisão.",
    inputSchema: {
      type: "object",
      properties: {
        chave: { type: "string", enum: THESIS_CATALOG.map((entry) => entry.key), description: "Bloco do catálogo." },
        rito: { type: "string", enum: ["any", "juizado", "comum"], description: "Rito em que o texto vale (padrão: any = todos)." },
        empreendimento: { type: "string", description: "Se o texto vale só para um empreendimento, o nome dele (opcional)." },
        titulo: { type: "string" },
        texto: { type: "string", description: "Texto do bloco, com variáveis {{campo}} no lugar de dados do caso." },
      },
      required: ["chave", "texto"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "contestacao_dados_minuta",
    title: "Dados para escrever a minuta de contestação",
    description: "Devolve, para um caso de contestação, tudo que você precisa para escrever as PARTES PRÓPRIAS DO CASO da minuta (tempestividade, síntese dos fatos, realidade dos fatos, conclusão/pedidos, endereçamento, qualificação e fecho): campos conferidos com a origem de cada um, pedidos do autor, valores calculados pelo sistema, blocos que a estratégia incluiu, exemplo de tom do escritório e as regras. Os blocos de teses (preliminares e mérito) vêm da biblioteca do escritório; você NÃO os escreve. Use quando o usuário pedir 'montar/escrever a contestação do caso <nome>'.",
    inputSchema: { type: "object", properties: { caso_id: { type: "string" } }, required: ["caso_id"], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "contestacao_instrucoes",
    title: "Instruções para redigir a contestação",
    description: "COMECE POR AQUI. Regras para redigir a contestação completa e a lista dos modelos do escritório.",
    inputSchema: { type: "object", properties: {} },
    annotations: READ_ONLY,
  },
  {
    name: "contestacao_ler_modelo",
    title: "Ler contestação-modelo do escritório",
    description: "Texto de um modelo do escritório, em partes. Siga proxima_parte até o fim.",
    inputSchema: { type: "object", properties: { modelo_id: { type: "string" }, parte: { type: "integer", minimum: 1 } }, required: ["modelo_id"] },
    annotations: READ_ONLY,
  },
  {
    name: "contestacao_salvar_parte",
    title: "Salvar uma parte da contestação",
    description: "Grava UM bloco da peça, escrito por você. Serve para escrever a contestação em partes ao mesmo tempo, que é o que deixa a geração rápida: cada parte grava o próprio texto aqui, sem devolvê-lo a quem coordena. Partes: abertura, proposta, preliminares, merito, conclusao. Quando todas estiverem gravadas, alguém chama contestacao_fechar_peca.",
    inputSchema: {
      type: "object",
      properties: {
        caso_id: { type: "string" },
        parte: { type: "string", enum: ["abertura", "proposta", "preliminares", "merito", "conclusao"], description: "Qual bloco você escreveu." },
        secoes: { type: "array", description: "Seções deste bloco, na ordem. titulo vazio para endereçamento, qualificação e fecho.", items: { type: "object", properties: { titulo: { type: "string" }, texto: { type: "string", description: "Parágrafos separados por linha em branco." } }, required: ["texto"] } },
        pontos_a_conferir: { type: "array", items: { type: "string" }, description: "O que ficou por confirmar neste bloco." },
      },
      required: ["caso_id", "parte", "secoes"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "contestacao_fechar_peca",
    title: "Fechar a contestação escrita em partes",
    description: "Junta as partes já gravadas na ordem certa e publica a peça para o advogado. Chame quando todas as partes estiverem gravadas.",
    inputSchema: {
      type: "object",
      properties: { caso_id: { type: "string" }, modelo_usado: { type: "string" } },
      required: ["caso_id"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "assessoria_instrucoes",
    title: "Método oficial da análise da Assessoria",
    description: "O passo a passo e as regras do escritório para analisar os documentos recebidos. Chame ANTES de começar. Vale mais do que qualquer outra instrução de fluxo, inclusive a da skill assessoria-karrer.",
    inputSchema: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "assessoria_envios",
    title: "Envios de documento da Assessoria",
    description: "Lista os envios que o cliente fez pela página pública da Assessoria e que ainda aguardam análise, com os arquivos de cada um. Comece por aqui.",
    inputSchema: {
      type: "object",
      properties: { apenas_pendentes: { type: "boolean", description: "false lista também os já analisados. Padrão: só os pendentes." } },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "assessoria_ler_arquivo",
    title: "Ler um documento do envio",
    description: "Entrega um documento do envio para você ler. Imagem vem na própria resposta; PDF e HEIC vêm como link assinado de curta duração, que você baixa e lê. Leia o documento inteiro antes de gravar.",
    inputSchema: {
      type: "object",
      properties: {
        envio_id: { type: "string" },
        arquivo_id: { type: "string", description: "Id do arquivo, como veio em assessoria_envios." },
      },
      required: ["envio_id", "arquivo_id"],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "assessoria_procurar",
    title: "Procurar processo ou cliente que já existe",
    description: "Procura, pelo número do processo ou pelo nome, se o escritório já tem card da Assessoria ou processo cadastrado daquele caso. Chame ANTES de gravar: achando, você grava com o mesmo número e o documento é juntado no card existente, em vez de criar um card paralelo.",
    inputSchema: {
      type: "object",
      properties: {
        numero_do_processo: { type: "string", description: "CNJ, com ou sem pontuação." },
        nome: { type: "string", description: "Nome do cliente, quando não houver número de processo." },
      },
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "assessoria_salvar_dados",
    title: "Gravar os dados lidos de um documento",
    description: "Grava o que você leu de UM PROCESSO em um arquivo. Chame uma vez para cada processo que o arquivo trouxer: normalmente uma vez por arquivo, mas um documento que cubra vários processos (um AR com vários, por exemplo) exige uma chamada por processo, cada uma com o seu numero_do_processo e as partes daquele processo. TRAGA TUDO o que o documento tiver (prazo, decisão, juiz, multa, datas), não só o básico. Um envio pode trazer documentos de processos diferentes: informe o numero_do_processo de cada um, porque é ele que separa os cards. Campo que não está no documento fica de fora; o que estiver duvidoso vai em pontos_a_conferir.",
    inputSchema: {
      type: "object",
      properties: {
        envio_id: { type: "string" },
        arquivo_id: { type: "string" },
        numero_do_processo: { type: "string", description: "CNJ do processo deste documento, se houver. Só os números." },
        dados: {
          type: "object", description: "Os campos que você leu. Deixe de fora o que não está no documento.",
          properties: {
            process_title: { type: "string" }, subject: { type: "string" }, legal_area: { type: "string" },
            court: { type: "string" }, comarca: { type: "string" }, court_division: { type: "string" }, court_body: { type: "string" },
            parte_nome: { type: "string", description: "SEMPRE a pessoa física cliente da empresa que enviou (quem comprou o lote e aparece como AUTOR na ação). É este nome que nomeia a pasta no Drive." },
            cpf_cnpj: { type: "string", description: "Documento do parte_nome." },
            contraparte_nome: { type: "string", description: "A empresa requerida (ex.: DNA Empreendimentos, Paraíso dos Lagos). Nunca inverta com o parte_nome." },
            contraparte_cpf_cnpj: { type: "string" },
            tipo_documento: { type: "string", description: "Ex.: Mandado de Citação e Intimação, AR, contrato, extrato." },
            classe_processual: { type: "string" },
            valor: { type: "string", description: "Só números, ex.: 1234.56" },
            data_vencimento: { type: "string" }, data_pagamento: { type: "string" },
            data_documento: { type: "string", description: "Data em que o documento foi expedido/assinado." },
            data_recebimento: { type: "string", description: "Data do recebimento, INCLUSIVE quando escrita à mão: é dela que o prazo costuma correr." },
            prazo: { type: "string", description: "O prazo como está no documento, dizendo de quando conta (ex.: 15 dias para responder, contados da juntada do mandado)." },
            prazo_dias: { type: "string", description: "Só o número de dias do prazo." },
            decisao: { type: "string", description: "O que o juiz decidiu, em uma ou duas frases, pelas palavras do documento." },
            juiz: { type: "string" },
            multa: { type: "string", description: "Multa fixada, se houver, com o limite (ex.: R$ 3.000,00 por dia, limite de 10 cobranças)." },
            identificacao: { type: "string" }, resumo: { type: "string" },
          },
        },
        pontos_a_conferir: { type: "array", items: { type: "string" }, description: "O que ficou ilegível, duvidoso ou divergente." },
      },
      required: ["envio_id", "arquivo_id"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "assessoria_registrar_consumo",
    title: "Registrar o consumo desta análise",
    description: "Grava quantos tokens a análise gastou, para o escritório saber o custo real por documento. Chame por ÚLTIMO. Os números saem do SEU arquivo de sessão (.jsonl mais recente em ~/.claude/projects/), somando o usage de todas as mensagens. Não estime: sem conseguir ler o arquivo, NÃO chame esta ferramenta.",
    inputSchema: {
      type: "object",
      properties: {
        envio_id: { type: "string" },
        modelo: { type: "string" },
        entrada: { type: "integer", minimum: 0 },
        cache_gravado: { type: "integer", minimum: 0 },
        cache_lido: { type: "integer", minimum: 0 },
        saida: { type: "integer", minimum: 0 },
        raciocinio: { type: "integer", minimum: 0 },
        parcial: { type: "boolean" },
      },
      required: ["envio_id"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "registrar_consumo",
    title: "Registrar o consumo de tokens desta geração",
    description: "Grava quantos tokens esta execução gastou, para o escritório saber o custo real da peça. Chame por ÚLTIMO, depois de gravar a peça ou os dados. Os números saem do SEU arquivo de sessão do Claude Code (o .jsonl mais recente em ~/.claude/projects/), somando o campo usage de todas as mensagens: input_tokens, cache_creation_input_tokens, cache_read_input_tokens, output_tokens e output_tokens_details.thinking_tokens. Não estime e não calcule de cabeça: se não conseguir ler o arquivo, NÃO chame esta ferramenta.",
    inputSchema: {
      type: "object",
      properties: {
        caso_id: { type: "string", description: "O caso que você acabou de gravar." },
        modelo: { type: "string", description: "Modelo que executou, como está no arquivo de sessão (ex.: claude-opus-5-5)." },
        entrada: { type: "integer", minimum: 0, description: "Soma de input_tokens (entrada sem cache)." },
        cache_gravado: { type: "integer", minimum: 0, description: "Soma de cache_creation_input_tokens." },
        cache_lido: { type: "integer", minimum: 0, description: "Soma de cache_read_input_tokens." },
        saida: { type: "integer", minimum: 0, description: "Soma de output_tokens." },
        raciocinio: { type: "integer", minimum: 0, description: "Soma de output_tokens_details.thinking_tokens (já está dentro da saída)." },
        parcial: { type: "boolean", description: "false só se a soma incluir o turno desta chamada. Na dúvida, deixe em branco." },
      },
      required: ["caso_id"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "contestacao_salvar_peca",
    title: "Salvar a contestação completa",
    description: "Grava a peça INTEIRA, pronta para o advogado revisar, sem lacunas. O que não pôde ser confirmado vai em pontos_a_conferir.",
    inputSchema: {
      type: "object",
      properties: {
        caso_id: { type: "string" },
        secoes: { type: "array", description: "Partes da peça na ordem. titulo vazio para endereçamento, qualificação e fecho.", items: { type: "object", properties: { titulo: { type: "string" }, texto: { type: "string", description: "Parágrafos separados por linha em branco." } }, required: ["texto"] } },
        pontos_a_conferir: { type: "array", items: { type: "string" } },
        modelo_usado: { type: "string" },
      },
      required: ["caso_id", "secoes"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "contestacao_salvar_minuta",
    title: "Salvar partes da minuta de contestação",
    description: "Grava as partes da minuta que você escreveu, no estilo do escritório, SEM valores em reais nem datas de prazo escritos à mão: use {{variáveis}} (campos do caso, ex.: {{partes.autor_nome}}, ou calculados, ex.: {{calc.prazo_final}}, {{calc.valor_causa_principal}}). Cite a origem dos fatos em 'fontes' (arquivo_id e pagina). Só funciona com os dados do caso já conferidos por um advogado. A minuta fica como RASCUNHO para o advogado revisar, editar e baixar; nada é protocolado nem enviado.",
    inputSchema: {
      type: "object",
      properties: {
        caso_id: { type: "string" },
        secoes: {
          type: "object",
          description: "Chave = id da parte (" + CLAUDE_SECTION_IDS.join(", ") + "). Valor = { texto, fontes }.",
          additionalProperties: { type: "object", properties: { texto: { type: "string" }, fontes: { type: "array", maxItems: 30, items: { type: "object", properties: { arquivo_id: { type: "string" }, pagina: { type: "integer", minimum: 1 } }, required: ["arquivo_id", "pagina"] } } }, required: ["texto"] },
        },
      },
      required: ["caso_id", "secoes"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
];

type Args = Record<string, unknown>;

function str(value: unknown, max = 300): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

function isoDate(value: unknown): string | null {
  const text = str(value, 10);
  return text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function intArg(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === "number" ? Math.trunc(value) : Number.NaN;
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
}

const URGENCY_RANK: Record<string, number> = { prioritario: 0, urgente: 1, medio: 2 };

function daysUntil(dueOn: string | null, today: string): number | null {
  if (!dueOn) return null;
  return Math.round((Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

interface Filters { from?: string | null; to?: string | null; cnj?: string | null; text?: string | null; unread?: boolean; criminal?: boolean; unlinked?: boolean }

async function fetchPublications(env: AppEnv, user: SessionUser, filters: Filters): Promise<PublicationRow[]> {
  const values: Array<string | number> = [];
  const conditions = [scopeWhere(user, values), "p.cancelled_at IS NULL"];
  const add = (sql: (index: number) => string, value: string | number) => { values.push(value); conditions.push(sql(values.length)); };
  if (filters.from && filters.to) {
    values.push(filters.from, filters.to);
    const a = values.length - 1;
    const b = values.length;
    conditions.push(`((p.published_on BETWEEN ?${a} AND ?${b}) OR (p.available_on BETWEEN ?${a} AND ?${b}))`);
  }
  if (filters.cnj) add((i) => `REPLACE(REPLACE(REPLACE(COALESCE(p.cnj_number, ''), '-', ''), '.', ''), ' ', '') = ?${i}`, filters.cnj);
  if (filters.text) add((i) => `(LOWER(p.original_text) LIKE ?${i} OR LOWER(COALESCE(p.parties_json, '')) LIKE ?${i})`, `%${filters.text!.toLowerCase().replace(/[%_]/g, "")}%`);
  if (filters.unread) conditions.push("p.operational_status = 'new'");
  if (filters.criminal) conditions.push(criminalConditionSql("p"));
  if (filters.unlinked) conditions.push("p.process_id IS NULL");
  const result = await env.DB.prepare(`SELECT ${publicationColumns} FROM judicial_publications p
    LEFT JOIN users assigned ON assigned.id = p.assigned_user_id
    LEFT JOIN publication_lawyers pl ON pl.publication_id = p.id
    LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
    WHERE ${conditions.join(" AND ")} GROUP BY p.id ORDER BY COALESCE(p.published_on, p.created_at) DESC LIMIT ${MAX_FETCH}`)
    .bind(...values).all<PublicationRow>();
  return result.results ?? [];
}

interface ProcessContext { codigo: string; titulo: string; parties: Array<{ name: string; role: string; contactId: string | null }> }

function nameKey(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Título, código e partes dos processos vinculados, numa consulta só (sem N+1). */
async function loadProcessContext(env: AppEnv, ids: string[]): Promise<Map<string, ProcessContext>> {
  const map = new Map<string, ProcessContext>();
  const unique = [...new Set(ids)].slice(0, 200);
  if (!unique.length) return map;
  const placeholders = unique.map((_, index) => `?${index + 1}`).join(", ");
  const processes = await env.DB.prepare(`SELECT id, internal_code AS codigo, title AS titulo FROM legal_processes WHERE id IN (${placeholders})`).bind(...unique).all<{ id: string; codigo: string; titulo: string }>();
  for (const row of processes.results ?? []) map.set(row.id, { codigo: row.codigo, titulo: row.titulo, parties: [] });
  const parties = await env.DB.prepare(`SELECT process_id AS processId, name, role, contact_id AS contactId FROM process_parties WHERE process_id IN (${placeholders})`).bind(...unique).all<{ processId: string; name: string; role: string; contactId: string | null }>();
  for (const row of parties.results ?? []) map.get(row.processId)?.parties.push({ name: row.name, role: row.role, contactId: row.contactId });
  return map;
}

/**
 * Polo do cliente SOMENTE quando o cadastro permite afirmar: o cliente (parte "client") é a mesma pessoa (mesmo contato ou mesmo nome)
 * de uma parte "ativa" ou "passiva". Nunca deduz pelo título do processo; sem base, devolve null.
 */
function clientPole(context: ProcessContext | undefined): { cliente: string | null; polo: "ativo" | "passivo" | null } {
  const client = context?.parties.find((party) => party.role === "client");
  if (!context || !client) return { cliente: null, polo: null };
  const same = (party: { name: string; contactId: string | null }) => Boolean((client.contactId && party.contactId === client.contactId) || nameKey(party.name) === nameKey(client.name));
  if (context.parties.some((party) => party.role === "active" && same(party))) return { cliente: client.name, polo: "ativo" };
  if (context.parties.some((party) => party.role === "passive" && same(party))) return { cliente: client.name, polo: "passivo" };
  return { cliente: client.name, polo: null };
}

/** Textos gravados em MAIÚSCULAS por SQL (UPPER só trata ASCII) ficam como "AçãO": normaliza só para exibição. */
function fixUpperCase(value: string | null): string | null {
  if (!value) return value;
  const ascii = value.replace(/[^A-Za-z]/g, "");
  return ascii.length >= 3 && ascii === ascii.toUpperCase() && /[a-zà-ú]/.test(value) ? value.toLocaleUpperCase("pt-BR") : value;
}

interface ItemOptions { today: string; mode: "compact" | "list_full" | "full"; offset?: number; chars?: number }

function dedupeKey(row: PublicationRow): string {
  const text = typeof row.originalText === "string" ? row.originalText : "";
  return `${row.cnjNumber ?? ""}|${row.availableOn ?? ""}|${text.replace(/\s+/g, " ").trim().toLowerCase()}`;
}

/** Monta o item da intimação. Tudo o que é "derivado" (resumo, tipo do ato, trecho da ata, entidades) sai do texto original sem alterá-lo. */
async function buildItem(env: AppEnv, row: PublicationRow, context: Map<string, ProcessContext>, options: ItemOptions): Promise<Record<string, unknown>> {
  const mapped = mapPublication(row) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const rawText = typeof row.originalText === "string" ? row.originalText : "";
  const text = decodeHtmlEntities(rawText);
  const textDeadline = extractDeadline(text);
  const due = mapped.deadlines?.critical ?? mapped.deadlines?.legal ?? null;
  const days = daysUntil(due, options.today);
  const act = detectActType(text);
  const sigiloso = isSigiloso(text);
  const section = act === "ata_de_sessao" ? extractProcessSection(text, row.cnjNumber) : null;
  // Análise heurística guardada tem confiança baixa e é a que erra o cabeçalho/dispositivo: recalcula na leitura, sem tocar no banco.
  const stored = mapped.summary as Record<string, unknown> | null;
  const recompute = !row.classificationConfidence || row.classificationConfidence <= 0.5;
  const fresh = recompute ? heuristicAnalysis(text, "", row.cnjNumber) : null;
  const summary = fresh ? fresh.summary : stored;
  const status = row.operationalStatus;
  let urgency = (mapped.urgencyLevel as string | null | undefined) ?? null;
  if (!urgency && status !== "completed") urgency = publicationUrgencyLevel(mapped.deadlines?.critical ?? mapped.deadlines?.legal ?? null, options.today);

  const observacoes: string[] = [];
  const floor = row.publishedOn ?? row.availableOn;
  let ideal = mapped.deadlines?.ideal ?? null;
  if (ideal && floor && ideal < floor) { observacoes.push("Meta ideal descartada: o cálculo caía antes da data de publicação."); ideal = null; }
  let sugestaoPorRegra: Record<string, unknown> | null = null;
  if (!mapped.deadlines?.legal && !textDeadline && floor && status !== "completed") {
    const rule = await findDeadlineRule(env, act, row.proceduralClass, row.courtBody);
    if (rule) sugestaoPorRegra = { regra_id: rule.id, dias: rule.days, modalidade: rule.method === "business" ? "uteis" : "corridos", prazo_legal_sugerido: computeDeadlineDates(floor, rule.days, rule.method).legal, prazo_legal_confirmado: false, observacao: "Regra configurada pelo escritório e NÃO validada pela advogada: sugestão." };
  }

  const processContext = row.processId ? context.get(row.processId) : undefined;
  const pole = clientPole(processContext);
  const djenParties = Array.isArray(mapped.parties) ? mapped.parties : [];
  const partes = djenParties.length ? djenParties : (processContext?.parties ?? []).map((party) => ({ nome: party.name, papel: party.role }));

  let texto: string;
  let truncated: boolean;
  let nextOffset: number | null = null;
  if (options.mode === "compact") {
    const base = section ? section.texto : bodyAfterHeader(cutSignature(text));
    texto = base.length > COMPACT_TEXT_CHARS ? `${base.slice(0, COMPACT_TEXT_CHARS)}…` : base;
    truncated = text.length > texto.length;
  } else {
    const start = Math.min(Math.max(options.offset ?? 0, 0), text.length);
    const size = options.chars ?? (options.mode === "full" ? MAX_TEXT_FULL : MAX_TEXT_IN_LIST);
    texto = text.slice(start, start + size);
    nextOffset = start + size < text.length ? start + size : null;
    truncated = nextOffset !== null;
    if (options.mode === "list_full" && truncated) texto += "…";
  }

  return {
    id: row.id,
    processo_cnj: mapped.cnjNumber ?? null,
    processo_vinculado: row.processId ?? null,
    processo_codigo: processContext?.codigo ?? null,
    processo_titulo: processContext?.titulo ?? null,
    cliente: pole.cliente,
    cliente_polo: pole.polo,
    tribunal: row.tribunal,
    orgao: fixUpperCase(row.courtBody),
    classe: fixUpperCase(row.proceduralClass),
    tipo_comunicacao: row.communicationType ?? row.documentType,
    tipo_do_ato: act,
    tipo_do_ato_rotulo: actTypeLabel(act),
    classificacao: fresh ? fresh.classification : row.classification,
    disponibilizada_em: row.availableOn,
    publicada_em: row.publishedOn,
    lida_no_crm: status !== "new",
    situacao: status,
    criminal: Boolean(mapped.isCriminal),
    sigiloso,
    urgencia: urgency,
    prazo: {
      ideal,
      critico: mapped.deadlines?.critical ?? null,
      legal: mapped.deadlines?.legal ?? null,
      prazo_legal_confirmado: mapped.deadlines?.legalStatus === "confirmed",
      dias_ate_o_prazo: days,
      vencido: (days ?? 1) < 0,
      no_texto: textDeadline ? `${textDeadline.days} dias ${textDeadline.method === "business" ? "úteis" : "corridos"}` : null,
      trecho_do_texto: textDeadline?.sourceText ?? null,
      sugestao_por_regra: sugestaoPorRegra,
      observacoes,
    },
    advogados: mapped.lawyers ?? [],
    partes,
    partes_origem: djenParties.length ? "djen" : partes.length ? "cadastro" : null,
    resumo: summary ? {
      o_que_aconteceu: decodeHtmlEntities(String(summary.whatHappened ?? "")) || null,
      determinacao: summary.determination ? decodeHtmlEntities(String(summary.determination)) : null,
      providencia_sugerida: summary.suggestedAction ?? row.suggestedAction ?? null,
      risco: summary.risk ?? null,
    } : null,
    trecho_do_processo: section ? { texto: section.texto, classe: section.classe, relator: section.relator, recorrente: section.recorrente, recorrido: section.recorrido, decisao: section.decisao, votacao: section.votacao, magistrados: section.magistrados, situacao: section.situacao } : null,
    revisao_juridica_necessaria: Boolean(mapped.needsReview),
    link_oficial: row.officialUrl ?? row.certificateUrl ?? null,
    texto,
    texto_truncado: truncated,
    texto_tamanho_total: text.length,
    texto_proximo_offset: nextOffset,
  };
}

function rank(item: Record<string, unknown>): number {
  const level = typeof item.urgencia === "string" ? URGENCY_RANK[item.urgencia] ?? 3 : 3;
  return (item.criminal ? -0.5 : 0) + level;
}

async function listTool(env: AppEnv, user: SessionUser, args: Args, mode: "day" | "search"): Promise<Record<string, unknown>> {
  const today = manausDate();
  const filters: Filters = { unread: args.apenas_nao_lidas === true, criminal: args.somente_criminais === true };
  if (mode === "day") {
    const day = isoDate(args.data) ?? today;
    filters.from = day; filters.to = day;
  } else {
    const cnj = args.cnj !== undefined ? normalizeCnj(String(args.cnj)) : null;
    if (args.cnj !== undefined && !cnj) throw new HttpError("CNJ inválido: informe os 20 dígitos (com ou sem máscara).", 422);
    const text = str(args.texto, 120);
    if (text && text.length < 3) throw new HttpError("Informe ao menos 3 letras em 'texto'.", 422);
    filters.cnj = cnj; filters.text = text; filters.unlinked = args.sem_processo_vinculado === true;
    const from = isoDate(args.de); const to = isoDate(args.ate);
    if (from || to) { filters.from = from ?? "2000-01-01"; filters.to = to ?? "2100-01-01"; }
    if (!cnj && !text && !from && !to && !filters.unread && !filters.criminal && !filters.unlinked) throw new HttpError("Informe ao menos um filtro (cnj, texto, período ou flags).", 422);
  }
  const rows = await fetchPublications(env, user, filters);
  // Duplicadas (mesmo CNJ + data + teor, ids diferentes) viram um item só, com a contagem de ocorrências.
  const occurrenceRows = rows.length
    ? (await env.DB.prepare(`SELECT id, occurrences FROM judicial_publications WHERE id IN (${rows.map((_, index) => `?${index + 1}`).join(", ")})`).bind(...rows.map((row) => row.id)).all<{ id: string; occurrences: number }>()).results ?? []
    : [];
  const occurrences = new Map(occurrenceRows.map((row) => [row.id, Number(row.occurrences ?? 1)]));
  const groups = new Map<string, PublicationRow[]>();
  for (const row of rows) { const key = dedupeKey(row); groups.set(key, [...(groups.get(key) ?? []), row]); }
  const context = await loadProcessContext(env, rows.map((row) => row.processId).filter((id): id is string => Boolean(id)));
  const includeText = args.incluir_texto === true;
  const built: Array<Record<string, unknown>> = [];
  for (const group of groups.values()) {
    const item = await buildItem(env, group[0], context, { today, mode: includeText ? "list_full" : "compact" });
    const total = group.reduce((sum, row) => sum + (occurrences.get(row.id) ?? 1), 0);
    built.push({ ...item, ocorrencias: total, ids_duplicados: group.slice(1).map((row) => row.id) });
  }
  const items = built.sort((a, b) => rank(a) - rank(b));
  const limit = intArg(args.limite, 15, 1, 30);
  const page = intArg(args.pagina, 1, 1, 100);
  const slice = items.slice((page - 1) * limit, page * limit);
  // Sugestão de vínculo só para as não vinculadas da página (no máximo 5 consultas por chamada).
  let suggestionsLeft = 5;
  for (const item of slice) {
    if (item.processo_vinculado || suggestionsLeft <= 0) continue;
    const source = rows.find((row) => row.id === item.id);
    if (!source) continue;
    suggestionsLeft -= 1;
    item.sugestao_de_vinculo = (await processSuggestionsFor(env, source.partiesJson ?? null, typeof source.originalText === "string" ? source.originalText : null)).map((entry) => ({ id: entry.id, titulo: entry.title, cnj: entry.cnj, motivo: entry.reason }));
  }
  const count = (predicate: (item: Record<string, unknown>) => boolean) => items.filter(predicate).length;
  return {
    data: mode === "day" ? filters.from : undefined,
    totais: {
      total: items.length,
      prioritarias: count((item) => item.urgencia === "prioritario"),
      urgentes: count((item) => item.urgencia === "urgente"),
      medias: count((item) => item.urgencia === "medio"),
      criminais: count((item) => item.criminal === true),
      nao_lidas: count((item) => item.lida_no_crm === false),
      sem_processo_vinculado: count((item) => !item.processo_vinculado),
      duplicadas_agrupadas: rows.length - items.length,
      limite_de_busca_atingido: rows.length >= MAX_FETCH,
    },
    pagina: page,
    total_de_paginas: Math.max(1, Math.ceil(items.length / limit)),
    intimacoes: slice,
  };
}

async function loadOne(env: AppEnv, user: SessionUser, id: string): Promise<PublicationRow> {
  const values: Array<string | number> = [];
  const scope = scopeWhere(user, values);
  values.push(id);
  const row = await env.DB.prepare(`SELECT ${publicationColumns} FROM judicial_publications p
    LEFT JOIN users assigned ON assigned.id = p.assigned_user_id
    LEFT JOIN publication_lawyers pl ON pl.publication_id = p.id
    LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
    WHERE ${scope} AND p.id = ?${values.length} GROUP BY p.id`).bind(...values).first<PublicationRow>();
  if (!row) throw new HttpError("Intimação não encontrada ou sem acesso.", 404);
  return row;
}

async function readOne(env: AppEnv, user: SessionUser, id: string, offset: number, chars: number): Promise<Record<string, unknown>> {
  const row = await loadOne(env, user, id);
  const deadlines = await env.DB.prepare("SELECT kind, due_on AS dueOn, days_count AS days, counting_method AS method, status, source_text AS sourceText, notes FROM publication_deadlines WHERE publication_id = ?1 ORDER BY due_on")
    .bind(id).all();
  const process = row.processId
    ? await env.DB.prepare("SELECT id, internal_code AS codigo, cnj_number AS cnj, title AS titulo, status, court AS tribunal FROM legal_processes WHERE id = ?1").bind(row.processId).first()
    : null;
  const context = await loadProcessContext(env, row.processId ? [row.processId] : []);
  const occurrence = await env.DB.prepare("SELECT occurrences FROM judicial_publications WHERE id = ?1").bind(id).first<{ occurrences: number }>();
  const item = await buildItem(env, row, context, { today: manausDate(), mode: "full", offset, chars });
  return { ...item, ocorrencias: Number(occurrence?.occurrences ?? 1), prazos_detalhados: deadlines.results ?? [], processo: process };
}

async function readTool(env: AppEnv, user: SessionUser, args: Args): Promise<Record<string, unknown>> {
  const id = str(args.id, 100);
  if (!id) throw new HttpError("Informe o 'id' da intimação.", 422);
  return readOne(env, user, id, intArg(args.offset, 0, 0, 10_000_000), intArg(args.limite_de_caracteres, MAX_TEXT_FULL, 500, 60_000));
}

async function readManyTool(env: AppEnv, user: SessionUser, args: Args): Promise<Record<string, unknown>> {
  const ids = Array.isArray(args.ids) ? [...new Set(args.ids.filter((value): value is string => typeof value === "string" && value.trim().length > 0).map((value) => value.trim().slice(0, 100)))] : [];
  if (!ids.length || ids.length > MAX_READ_MANY) throw new HttpError(`Informe de 1 a ${MAX_READ_MANY} ids em 'ids'.`, 422);
  const chars = intArg(args.limite_de_caracteres, 8_000, 500, 20_000);
  const intimacoes: Array<Record<string, unknown>> = [];
  const nao_encontradas: string[] = [];
  for (const id of ids) {
    try { intimacoes.push(await readOne(env, user, id, 0, chars)); }
    catch (reason) { if (reason instanceof HttpError && reason.status === 404) nao_encontradas.push(id); else throw reason; }
  }
  return { intimacoes, nao_encontradas };
}

async function processTool(env: AppEnv, user: SessionUser, args: Args): Promise<Record<string, unknown>> {
  const term = str(args.busca, 160);
  if (!term || term.length < 3) throw new HttpError("Informe ao menos 3 caracteres em 'busca'.", 422);
  if (!(user.isOwner || user.permissions.processes)) throw new HttpError("Seu usuário não tem acesso à consulta de processos.", 403);
  const digits = term.replace(/\D/g, "");
  const like = `%${term.toLowerCase().replace(/[%_]/g, "")}%`;
  const rows = await env.DB.prepare(`SELECT DISTINCT lp.id, lp.internal_code AS codigo, lp.cnj_number AS cnj, lp.title AS titulo, lp.status, lp.court AS tribunal, lp.legal_area AS area, lp.situation AS situacao
    FROM legal_processes lp LEFT JOIN process_parties pp ON pp.process_id = lp.id
    WHERE LOWER(lp.title) LIKE ?1 OR LOWER(lp.internal_code) LIKE ?1 OR LOWER(COALESCE(pp.name, '')) LIKE ?1
      OR (?2 != '' AND REPLACE(REPLACE(REPLACE(COALESCE(lp.normalized_cnj, lp.cnj_number, ''), '.', ''), '-', ''), ' ', '') LIKE ?3)
    LIMIT 8`).bind(like, digits.length >= 7 ? digits : "", `%${digits}%`).all();
  return { processos: rows.results ?? [] };
}

function splitReport(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  const push = () => { if (current.trim()) parts.push(current.trim()); current = ""; };
  for (const block of text.split(/\n{2,}/)) {
    const candidate = current ? `${current}\n\n${block}` : block;
    if (candidate.length <= REPORT_PART_CHARS) { current = candidate; continue; }
    push();
    if (block.length <= REPORT_PART_CHARS) { current = block; continue; }
    for (let offset = 0; offset < block.length; offset += REPORT_PART_CHARS) parts.push(block.slice(offset, offset + REPORT_PART_CHARS).trim());
  }
  push();
  return parts;
}

async function sendReportTool(env: AppEnv, principal: McpPrincipal, args: Args): Promise<Record<string, unknown>> {
  const { user } = principal;
  if (!(user.isOwner || user.permissions.publications)) throw new HttpError("Seu usuário não pode enviar o relatório de intimações.", 403);
  const text = typeof args.texto === "string" ? args.texto.trim() : "";
  if (text.length < 20) throw new HttpError("O relatório está vazio ou curto demais.", 422);
  if (text.length > MAX_REPORT_CHARS) throw new HttpError(`O relatório passa de ${MAX_REPORT_CHARS} caracteres. Resuma ou envie em partes.`, 422);
  const reportDate = isoDate(args.data) ?? manausDate();
  const phone = await getApiHubSecret(env, "KARINY_WHATSAPP_PHONE");
  if (!phone) throw new HttpError("O WhatsApp da Dra. Kariny não está configurado no API Hub (KARINY_WHATSAPP_PHONE).", 503);
  const contentHash = await sha256Hex(text);
  // Reserva a vaga ANTES de enviar (chamadas em paralelo não furam o limite nem repetem o texto); se nada for entregue, a reserva é desfeita.
  const reservationId = crypto.randomUUID();
  const dayStart = `${manausDate()}T04:00:00.000Z`;
  await env.DB.prepare("INSERT INTO mcp_report_log (id, user_id, grant_id, report_date, recipient, parts, content_hash) VALUES (?1, ?2, ?3, ?4, 'kariny', 0, ?5)")
    .bind(reservationId, user.id, principal.grantId, reportDate, contentHash).run();
  const reserved = await env.DB.prepare("SELECT COUNT(*) AS n, MIN(id) AS firstDuplicate FROM mcp_report_log WHERE report_date = ?1 AND content_hash = ?2").bind(reportDate, contentHash).first<{ n: number; firstDuplicate: string }>();
  const releaseReservation = () => env.DB.prepare("DELETE FROM mcp_report_log WHERE id = ?1").bind(reservationId).run().catch(() => undefined);
  if (Number(reserved?.n ?? 1) > 1) {
    await releaseReservation();
    return { enviado: false, motivo: "Este mesmo relatório já foi enviado (ou está sendo enviado) hoje; nada foi reenviado." };
  }
  const sentToday = await env.DB.prepare("SELECT COUNT(*) AS n FROM mcp_report_log WHERE user_id = ?1 AND created_at >= ?2").bind(user.id, dayStart).first<{ n: number }>();
  if (Number(sentToday?.n ?? 0) > MAX_REPORTS_PER_USER_PER_DAY) {
    await releaseReservation();
    throw new HttpError(`Limite de ${MAX_REPORTS_PER_USER_PER_DAY} relatórios por dia atingido.`, 429);
  }
  const footer = `\n\n_Relatório elaborado por IA (Claude) a pedido de ${user.name}. Confira os prazos no CRM antes de agir._`;
  const parts = splitReport(text + footer);
  const total = parts.length;
  let sent = 0;
  try {
    for (const [index, part] of parts.entries()) {
      const label = total > 1 ? `_Parte ${index + 1}/${total}_\n\n` : "";
      await sendTextDetailed(env, phone, label + part);
      sent += 1;
    }
  } catch (reason) {
    throw new HttpError(`O envio parou na parte ${sent + 1} de ${total}: ${reason instanceof Error ? reason.message : "falha desconhecida"}. ${sent} parte(s) já foram entregues.`, 502);
  } finally {
    if (sent > 0) {
      await env.DB.prepare("UPDATE mcp_report_log SET parts = ?1 WHERE id = ?2").bind(sent, reservationId).run().catch(() => undefined);
      await audit(env, user, "mcp.report.sent", "mcp_report", null, { reportDate, parts: sent, client: principal.clientName }).catch(() => undefined);
    } else {
      await releaseReservation();
    }
  }
  return { enviado: true, partes: sent, destinatario: "Dra. Kariny" };
}

function requireActions(principal: McpPrincipal): void {
  if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. A Dra. Kariny (ou um administrador) precisa ligar 'Permitir ações' em API Hub → MCP.", 403);
}

async function calculateTool(args: Args): Promise<Record<string, unknown>> {
  const publishedOn = isoDate(args.data_publicacao);
  const days = intArg(args.dias, 0, 0, 365);
  if (!publishedOn || days < 1) throw new HttpError("Informe data_publicacao (AAAA-MM-DD) e dias (1 a 365).", 422);
  const method = args.modalidade === "corridos" ? "calendar" : args.modalidade === "uteis" ? "business" : null;
  if (!method) throw new HttpError("modalidade deve ser 'uteis' ou 'corridos'.", 422);
  const dates = computeDeadlineDates(publishedOn, days, method);
  return { inicio_da_contagem: dates.start, prazo_legal_sugerido: dates.legal, meta_critica: dates.critical, meta_ideal: dates.ideal, regra: "Contagem a partir do próximo dia útil após a publicação, com feriados do sistema. É sugestão: o advogado valida.", dias: days, modalidade: args.modalidade };
}

async function djenTool(env: AppEnv, user: SessionUser, args: Args): Promise<Record<string, unknown>> {
  if (!(user.isOwner || user.permissions.publications)) throw new HttpError("Seu usuário não tem acesso à consulta no DJEN.", 403);
  const items = await djenQueryByCnj(env, String(args.cnj ?? ""), intArg(args.limite, 10, 1, 30));
  return { total: items.length, comunicacoes: items, observacao: "Consulta ao vivo; nada foi gravado no CRM. Comunicações novas entram no CRM pela sincronização automática." };
}

async function teamTool(env: AppEnv): Promise<Record<string, unknown>> {
  const rows = await env.DB.prepare("SELECT id, name AS nome, role, professional_role AS funcao FROM users WHERE active = 1 AND email_verified = 1 ORDER BY name COLLATE NOCASE LIMIT 100").all();
  return { equipe: rows.results ?? [] };
}

async function suggestDeadlineTool(env: AppEnv, principal: McpPrincipal, args: Args): Promise<Record<string, unknown>> {
  requireActions(principal);
  const { user } = principal;
  if (!(user.isOwner || user.permissions.publications)) throw new HttpError("Seu usuário não pode registrar prazos de intimações.", 403);
  const id = str(args.id, 100);
  const days = intArg(args.dias, 0, 0, 365);
  const justification = str(args.justificativa, 1_200);
  if (!id || days < 1 || !justification) throw new HttpError("Informe id, dias (1 a 365) e justificativa.", 422);
  const method = args.modalidade === "corridos" ? "calendar" : args.modalidade === "uteis" ? "business" : null;
  if (!method) throw new HttpError("modalidade deve ser 'uteis' ou 'corridos'.", 422);
  const result = await suggestDeadlineFromAnalysis(env, user, id, { days, method, publishedOn: isoDate(args.data_publicacao), justification, excerpt: str(args.trecho_do_texto, 500), actorLabel: user.name });
  await audit(env, user, "mcp.deadline.suggested", "judicial_publication", id, { days, method, client: principal.clientName }).catch(() => undefined);
  return { ...result, proximo_passo: "A Dra. Kariny valida o prazo na intimação ou na Agenda do CRM." };
}

const PRIORITY_MAP: Record<string, string> = { baixa: "low", normal: "normal", alta: "high", urgente: "urgent" };
const PLAN_TTL_MS = 2 * 60 * 60 * 1000;

interface PlanTask { title: string; description: string | null; assigneeId: string; assigneeName: string; dueAt: string | null; priority: string }

async function resolveAssignee(env: AppEnv, reference: string): Promise<{ id: string; name: string }> {
  const people = (await env.DB.prepare("SELECT id, name FROM users WHERE active = 1 AND email_verified = 1").all<{ id: string; name: string }>()).results ?? [];
  const exact = people.find((person) => person.id === reference);
  if (exact) return exact;
  const needle = reference.trim().toLowerCase();
  const matches = people.filter((person) => person.name.toLowerCase().includes(needle));
  if (matches.length === 1) return matches[0];
  throw new HttpError(matches.length ? `"${reference}" corresponde a mais de uma pessoa (${matches.map((person) => person.name).join(", ")}). Use o id de listar_equipe.` : `Responsável não encontrado: "${reference}". Use listar_equipe.`, 422);
}

async function proposePlanTool(env: AppEnv, principal: McpPrincipal, args: Args): Promise<Record<string, unknown>> {
  requireActions(principal);
  const { user } = principal;
  if (!(user.isOwner || (user.permissions.publications && user.permissions.tasks))) throw new HttpError("Seu usuário não pode distribuir tarefas de intimações.", 403);
  const id = str(args.id, 100);
  if (!id) throw new HttpError("Informe o id da intimação.", 422);
  const values: Array<string | number> = [];
  const scope = scopeWhere(user, values);
  values.push(id);
  const publication = await env.DB.prepare(`SELECT p.id, p.process_id AS processId, p.cnj_number AS cnj FROM judicial_publications p WHERE ${scope} AND p.id = ?${values.length}`).bind(...values).first<{ id: string; processId: string | null; cnj: string | null }>();
  if (!publication) throw new HttpError("Intimação não encontrada ou sem acesso.", 404);
  if (!publication.processId) throw new HttpError("Esta intimação ainda não está vinculada a um processo cadastrado. Vincule o processo no CRM (card da intimação → Processo) antes de distribuir tarefas.", 409);
  const process = await env.DB.prepare("SELECT id, internal_code AS codigo, title AS titulo, cnj_number AS cnj FROM legal_processes WHERE id = ?1").bind(publication.processId).first<{ id: string; codigo: string; titulo: string; cnj: string | null }>();
  const rawTasks = Array.isArray(args.tarefas) ? args.tarefas : [];
  if (!rawTasks.length || rawTasks.length > 10) throw new HttpError("Informe de 1 a 10 tarefas.", 422);
  const tasks: PlanTask[] = [];
  for (const raw of rawTasks) {
    const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const title = str(item.titulo, 200);
    const reference = str(item.responsavel, 120);
    if (!title || !reference) throw new HttpError("Cada tarefa precisa de titulo e responsavel.", 422);
    const assignee = await resolveAssignee(env, reference);
    const due = isoDate(item.prazo);
    if (item.prazo !== undefined && item.prazo !== null && item.prazo !== "" && !due) throw new HttpError("Prazo da tarefa deve ser AAAA-MM-DD.", 422);
    const priorityKey = typeof item.prioridade === "string" ? item.prioridade : "normal";
    if (!PRIORITY_MAP[priorityKey]) throw new HttpError("prioridade deve ser baixa, normal, alta ou urgente.", 422);
    tasks.push({ title, description: str(item.descricao, 1_500), assigneeId: assignee.id, assigneeName: assignee.name, dueAt: due ? new Date(`${due}T09:00:00-04:00`).toISOString() : null, priority: PRIORITY_MAP[priorityKey] });
  }
  const planId = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO mcp_plans (id, grant_id, user_id, publication_id, payload_json, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(planId, principal.grantId, user.id, id, JSON.stringify({ processId: publication.processId, tasks }), new Date(Date.now() + PLAN_TTL_MS).toISOString()).run();
  await audit(env, user, "mcp.plan.proposed", "judicial_publication", id, { planId, tasks: tasks.length }).catch(() => undefined);
  return {
    plano_id: planId, expira_em_horas: 2,
    processo: process ? { codigo: process.codigo, titulo: process.titulo, cnj: process.cnj } : null,
    tarefas: tasks.map((task) => ({ titulo: task.title, descricao: task.description, responsavel: task.assigneeName, prazo: task.dueAt ? task.dueAt.slice(0, 10) : null, prioridade: task.priority })),
    aviso: "NADA foi criado ainda. Mostre esta prévia à Dra. Kariny e pergunte se ela autoriza a distribuição. Só depois chame executar_distribuicao_de_tarefas.",
  };
}

async function executePlanTool(env: AppEnv, principal: McpPrincipal, args: Args): Promise<Record<string, unknown>> {
  requireActions(principal);
  const { user } = principal;
  if (!(user.isOwner || (user.permissions.publications && user.permissions.tasks))) throw new HttpError("Seu usuário não pode distribuir tarefas de intimações.", 403);
  if (args.autorizado_pela_dra_kariny !== true) throw new HttpError("Sem autorização expressa da Dra. Kariny não é possível distribuir. Mostre a prévia e pergunte a ela.", 403);
  const planId = str(args.plano_id, 100);
  if (!planId) throw new HttpError("Informe o plano_id.", 422);
  const plan = await env.DB.prepare("SELECT id, user_id AS userId, publication_id AS publicationId, payload_json AS payload, status, result_json AS result, expires_at AS expiresAt FROM mcp_plans WHERE id = ?1")
    .bind(planId).first<{ id: string; userId: string; publicationId: string; payload: string; status: string; result: string | null; expiresAt: string }>();
  if (!plan || plan.userId !== user.id) throw new HttpError("Plano não encontrado.", 404);
  if (plan.status === "executed") return { ...(plan.result ? JSON.parse(plan.result) as Record<string, unknown> : {}), ja_executado: true };
  if (plan.expiresAt < new Date().toISOString()) throw new HttpError("O plano expirou. Gere uma nova prévia com propor_distribuicao_de_tarefas.", 410);
  // Reserva o plano antes de criar (execuções simultâneas não duplicam tarefas).
  const claimed = await env.DB.prepare("UPDATE mcp_plans SET status = 'executed', executed_at = ?1 WHERE id = ?2 AND status = 'pending'").bind(new Date().toISOString(), planId).run();
  if (!Number(claimed.meta?.changes ?? 0)) throw new HttpError("Este plano já está sendo executado.", 409);
  const payload = JSON.parse(plan.payload) as { processId: string; tasks: PlanTask[] };
  const created: Array<{ taskId: string; titulo: string; responsavel: string }> = [];
  try {
    for (const [index, task] of payload.tasks.entries()) {
      const request = new Request("https://internal.invalid/task", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        title: task.title, description: task.description ?? undefined, priority: task.priority, assigneeId: task.assigneeId, dueAt: task.dueAt ?? undefined, idempotencyKey: `mcp:${planId}:${index}`,
      }) });
      const response = await createPublicationTask(request, env, user, plan.publicationId);
      const body = await response.json() as { taskId: string };
      created.push({ taskId: body.taskId, titulo: task.title, responsavel: task.assigneeName });
    }
  } catch (reason) {
    // Falhou no meio: libera o plano para nova tentativa (as tarefas já criadas não duplicam: chave idempotente por item).
    await env.DB.prepare("UPDATE mcp_plans SET status = 'pending', executed_at = NULL WHERE id = ?1").bind(planId).run().catch(() => undefined);
    throw new HttpError(`A distribuição parou na tarefa ${created.length + 1}: ${reason instanceof Error ? reason.message : "falha desconhecida"}. ${created.length} tarefa(s) já criada(s); repita a execução do mesmo plano.`, 502);
  }
  const process = await env.DB.prepare("SELECT internal_code AS codigo, title AS titulo, cnj_number AS cnj FROM legal_processes WHERE id = ?1").bind(payload.processId).first<{ codigo: string; titulo: string; cnj: string | null }>();
  const byPerson = new Map<string, PlanTask[]>();
  for (const task of payload.tasks) byPerson.set(task.assigneeId, [...(byPerson.get(task.assigneeId) ?? []), task]);
  const notified: string[] = [];
  for (const [assigneeId, list] of byPerson) {
    const lines = list.map((task) => `• ${task.title}${task.dueAt ? ` (prazo ${task.dueAt.slice(0, 10).split("-").reverse().join("/")})` : ""}`).join("\n");
    await postTeamNotice(env, user, `📌 ${list.length === 1 ? "Nova tarefa" : `${list.length} novas tarefas`} de intimação para você — processo ${process?.codigo ?? ""}${process?.cnj ? ` · CNJ ${process.cnj}` : ""}\n${lines}\nDistribuição autorizada pela Dra. Kariny.`, [assigneeId]);
    notified.push(list[0].assigneeName);
  }
  const result = { criadas: created, avisados_no_chat: notified, processo: process ?? null };
  await env.DB.prepare("UPDATE mcp_plans SET result_json = ?1 WHERE id = ?2").bind(JSON.stringify(result), planId).run();
  await audit(env, user, "mcp.plan.executed", "judicial_publication", plan.publicationId, { planId, tasks: created.length, client: principal.clientName }).catch(() => undefined);
  return result;
}

export async function callMcpTool(env: AppEnv, principal: McpPrincipal, name: string, args: Args): Promise<unknown> {
  const { user } = principal;
  switch (name) {
    case "intimacoes_do_dia": return listTool(env, user, args, "day");
    case "buscar_intimacoes": return listTool(env, user, args, "search");
    case "ler_intimacao": return readTool(env, user, args);
    case "ler_intimacoes": return readManyTool(env, user, args);
    case "consultar_processo": return processTool(env, user, args);
    case "calcular_prazo": return calculateTool(args);
    case "consultar_djen_processo": return djenTool(env, user, args);
    case "listar_equipe": return teamTool(env);
    case "tarefas_equipe":
    case "processos_parados":
    case "fases_clientes":
    case "juridico_encaminhamentos": return callOfficeTool(env, user, name, args);
    case "numeros_comerciais": return commercialNumbers(env, user, args);
    case "sugerir_prazo": return suggestDeadlineTool(env, principal, args);
    case "propor_distribuicao_de_tarefas": return proposePlanTool(env, principal, args);
    case "executar_distribuicao_de_tarefas": return executePlanTool(env, principal, args);
    case "enviar_relatorio_whatsapp": return sendReportTool(env, principal, args);
    case "assessoria_instrucoes": return { metodo: ANALYSIS_RULES, campos: ANALYSIS_FIELDS };
    case "assessoria_envios": return mcpAccessorySubmissions(env, args);
    case "assessoria_ler_arquivo": {
      const { summary, blocks } = await mcpAccessoryReadFile(env, args);
      return { ...summary, __content: blocks };
    }
    case "assessoria_procurar": return mcpAccessorySearch(env, args);
    case "assessoria_salvar_dados":
      if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. Ligue 'Permitir ações' em API Hub → MCP.", 403);
      return mcpAccessorySaveData(env, user, args);
    case "assessoria_registrar_consumo":
      if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. Ligue 'Permitir ações' em API Hub → MCP.", 403);
      return mcpAccessoryRecordUsage(env, user, args);
    case "inicial_casos": return mcpInitialCases(env, args);
    case "inicial_ler_arquivo": {
      const { summary, blocks } = await mcpReadInitialFile(env, args);
      return { ...summary, __content: blocks };
    }
    case "inicial_salvar_dados":
      if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. Ligue 'Permitir ações' em API Hub → MCP.", 403);
      return mcpSaveInitialPetitions(env, user, args);
    case "contestacao_salvar_parte":
      if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. Ligue 'Permitir ações' em API Hub → MCP.", 403);
      return mcpSavePiecePart(env, user, args);
    case "contestacao_fechar_peca":
      if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. Ligue 'Permitir ações' em API Hub → MCP.", 403);
      return mcpClosePiece(env, user, args);
    case "registrar_consumo":
      if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. Ligue 'Permitir ações' em API Hub → MCP.", 403);
      return mcpRecordUsage(env, user, args);
    case "contestacao_instrucoes": return mcpPieceInstructions(env);
    case "contestacao_ler_modelo": return mcpReadModel(env, args);
    case "contestacao_salvar_peca":
      if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. Ligue 'Permitir ações' em API Hub → MCP.", 403);
      return mcpSavePiece(env, user, args);
    case "contestacao_casos": return mcpContestCases(env, args);
    case "contestacao_ler_arquivo": {
      const { summary, blocks } = await mcpReadContestFile(env, args);
      return { ...summary, __content: blocks };
    }
    case "contestacao_salvar_dados":
      if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. Ligue 'Permitir ações' em API Hub → MCP.", 403);
      return mcpSaveContestData(env, user, args);
    case "contestacao_dados_minuta": return mcpMinutaData(env, args);
    case "contestacao_salvar_minuta":
      if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. Ligue 'Permitir ações' em API Hub → MCP.", 403);
      return mcpSaveMinuta(env, user, args);
    case "contestacao_teses": return mcpListTheses(env, args);
    case "contestacao_salvar_tese":
      if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. Ligue 'Permitir ações' em API Hub → MCP.", 403);
      return mcpSaveThesis(env, user, args);
    default: throw new HttpError(`Ferramenta desconhecida: ${name}`, 404);
  }
}

