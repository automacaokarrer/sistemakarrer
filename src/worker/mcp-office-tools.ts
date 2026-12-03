/** Consultas do escritório para o Claude (somente leitura), reaproveitando as mesmas regras e permissões das telas. */
import { arrangeJourney, type JourneyKey } from "../shared/journey";
import { loadClientPhases } from "./client-phases";
import { loadStalledProcesses } from "./controladoria-stalled";
import { HttpError } from "./http";
import { listLegalReferrals } from "./legal-referrals";
import { manausDate } from "./publications";
import { listTasks } from "./tasks";
import type { AppEnv, SessionUser } from "./types";

type Args = Record<string, unknown>;
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const text = (value: unknown, max = 120) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const int = (value: unknown, fallback: number, max: number) => (Number.isInteger(value) && Number(value) > 0 ? Math.min(Number(value), max) : fallback);
const plain = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const matches = (haystack: string, query: string) => plain(query).split(/\s+/).filter(Boolean).every((word) => plain(haystack).includes(word));
const need = (allowed: boolean, message: string) => { if (!allowed) throw new HttpError(message, 403); };

export const officeTools = [
  {
    name: "tarefas_equipe", title: "Tarefas da equipe",
    description: "Tarefas do escritório: situação, responsável, prazo, cliente e processo. situacao: abertas (padrão), atrasadas ou concluidas. Respeita a visibilidade do usuário da conexão. Somente leitura.",
    inputSchema: { type: "object", properties: { situacao: { type: "string", enum: ["abertas", "atrasadas", "concluidas"] }, responsavel: { type: "string", description: "Parte do nome" }, busca: { type: "string" }, limite: { type: "integer", minimum: 1, maximum: 100 } }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "processos_parados", title: "Processos parados",
    description: "Processos ativos sem movimentação do tribunal há N dias (padrão 30), do mais parado ao menos, com responsável, tarefas abertas, data mais recente no DJEN e no DataJud e quando foi conferido no DJEN. Arquivados no tribunal ficam fora. ATENÇÃO: se djen_conferido_em vier vazio, não afirme que o processo está parado sem conferir. Somente leitura.",
    inputSchema: { type: "object", properties: { dias: { type: "integer", minimum: 1, maximum: 720 }, responsavel: { type: "string" }, busca: { type: "string", description: "Nome, número ou código" }, sem_tarefa: { type: "boolean" }, limite: { type: "integer", minimum: 1, maximum: 100 } }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "fases_clientes", title: "Fases dos clientes",
    description: "Em que fase cada cliente está (do primeiro contato ao processo) e o que falta, separado por Tráfego e Karrer. Sem 'busca' devolve a contagem por fase; com 'busca' (nome ou telefone) devolve os clientes encontrados com as datas de cada etapa. Somente leitura.",
    inputSchema: { type: "object", properties: { busca: { type: "string" }, fase: { type: "string", enum: ["entry", "service", "documents", "contract_sent", "contract_signed", "legal", "filed", "process", "perdido"] }, origem: { type: "string", enum: ["trafego", "karrer"] }, limite: { type: "integer", minimum: 1, maximum: 100 } }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "juridico_encaminhamentos", title: "Jurídico: protocolo",
    description: "Clientes encaminhados ao Jurídico: quem aguarda protocolo (padrão) ou já protocolado, responsável pelo ajuizamento, quantidade de contratos, dias desde a assinatura, número do processo e dados que faltam no cadastro. Somente leitura.",
    inputSchema: { type: "object", properties: { situacao: { type: "string", enum: ["aguardando", "protocolados", "todos"] }, busca: { type: "string" } }, additionalProperties: false },
    annotations: READ_ONLY,
  },
];

async function tasksTool(env: AppEnv, user: SessionUser, args: Args) {
  need(user.role === "admin" || user.permissions.tasks, "Seu usuário não tem acesso às tarefas.");
  const wanted = args.situacao === "concluidas" ? "concluidas" : args.situacao === "atrasadas" ? "atrasadas" : "abertas";
  const url = new URL("https://internal/api/tasks");
  url.searchParams.set("limit", "100");
  if (wanted === "concluidas") url.searchParams.set("status", "done");
  if (text(args.busca)) url.searchParams.set("q", text(args.busca));
  const all: Array<Record<string, unknown>> = [];
  let pages = 1;
  for (let page = 1; page <= pages && page <= 10; page += 1) {
    url.searchParams.set("page", String(page));
    const body = await (await listTasks(env, url, user)).json() as { tasks: Array<Record<string, unknown>>; pagination?: { pages: number } };
    all.push(...body.tasks);
    pages = body.pagination?.pages ?? 1;
  }
  const today = manausDate();
  const owner = text(args.responsavel);
  const found = all.filter((task) => (wanted === "concluidas" || (task.status !== "done" && task.status !== "cancelled"))
    && (wanted !== "atrasadas" || (typeof task.dueAt === "string" && task.dueAt.slice(0, 10) < today))
    && (!owner || matches(String(task.assigneeName ?? ""), owner)));
  const byOwner: Record<string, number> = {};
  for (const task of found) { const name = String(task.assigneeName ?? "Sem responsável"); byOwner[name] = (byOwner[name] ?? 0) + 1; }
  return {
    situacao: wanted, total: found.length, por_responsavel: byOwner, consultadas_ate: pages > 10 ? "primeiras 1000 tarefas" : "todas",
    tarefas: found.slice(0, int(args.limite, 30, 100)).map((task) => ({ titulo: task.title, situacao: task.status, prioridade: task.priority, responsavel: task.assigneeName ?? null, prazo: task.dueAt ?? null, cliente: task.contactName ?? null, processo: task.processCode ?? task.processTitle ?? null })),
  };
}

async function stalledTool(env: AppEnv, user: SessionUser, args: Args) {
  need(user.role === "admin" || user.permissions.processes || user.permissions.publications, "Seu usuário não tem acesso aos processos.");
  const days = int(args.dias, 30, 720);
  const owner = text(args.responsavel);
  const query = text(args.busca);
  const found = (await loadStalledProcesses(env, manausDate()))
    .filter((item) => !item.neverMoved && !item.archived && item.stalledDays >= days
      && (!owner || matches(item.responsible ?? "sem responsável", owner))
      && (!query || matches(`${item.title} ${item.internalCode} ${item.cnj ?? ""} ${item.clientNames ?? ""}`, query))
      && (args.sem_tarefa !== true || item.openTasks === 0))
    .sort((a, b) => b.stalledDays - a.stalledDays);
  return {
    dias: days, total: found.length, conferidos_no_djen: found.filter((item) => item.djenCheckedOn).length,
    processos: found.slice(0, int(args.limite, 30, 100)).map((item) => ({ codigo: item.internalCode, numero: item.cnj, titulo: item.title, dias_parado: item.stalledDays, ultima_movimentacao: item.lastActivityOn, ultimo_lancamento: item.lastTitle,
      djen_mais_recente: item.lastDjenOn, datajud_mais_recente: item.lastDatajudOn, djen_conferido_em: item.djenCheckedOn, responsavel: item.responsible, origem_do_responsavel: item.responsibleSource, tarefas_abertas: item.openTasks, proxima_tarefa: item.nextTask })),
  };
}

async function phasesTool(env: AppEnv, user: SessionUser, args: Args) {
  need(user.role === "admin" || user.permissions.leads, "Seu usuário não tem acesso aos leads.");
  const origin = args.origem === "trafego" ? "traffic" : args.origem === "karrer" ? "karrer" : null;
  const clients = (await loadClientPhases(env)).filter((client) => !origin || client.origin === origin);
  const query = text(args.busca);
  const phase = text(args.fase);
  const labels = new Map(arrangeJourney({}).map((item) => [item.key, item.label]));
  const counts: Record<string, Record<string, number>> = { trafego: {}, karrer: {} };
  for (const client of clients) {
    const group = counts[client.origin === "traffic" ? "trafego" : "karrer"];
    const key = client.lost ? "Perdido ou sem viabilidade" : labels.get(client.phase)!;
    group[key] = (group[key] ?? 0) + 1;
  }
  if (!query && !phase) return { contagem_por_fase: counts };
  const found = clients.filter((client) => (!query || matches(`${client.name} ${client.phone}`, query) || (query.replace(/\D/g, "").length >= 6 && client.phone.includes(query.replace(/\D/g, ""))))
    && (!phase || (phase === "perdido" ? client.lost : !client.lost && client.phase === phase as JourneyKey)));
  return {
    contagem_por_fase: counts, total_encontrado: found.length,
    clientes: found.slice(0, int(args.limite, 20, 100)).map((client) => ({ nome: client.name, telefone: client.phone, origem: client.origin === "traffic" ? "trafego" : "karrer", fase_atual: client.lost ? "Perdido ou sem viabilidade" : labels.get(client.phase),
      etapas: arrangeJourney(client.dates).map((item) => ({ etapa: item.label, situacao: item.state === "done" ? "concluida" : item.state === "current" ? "atual" : "pendente", data: item.at, identificada_no_chat: client.fromChat?.includes(item.key) ?? false })),
      contratos_assinados: client.contracts, processos: client.processes, atendente: client.attendant, responsavel_ajuizamento: client.filingOwner })),
  };
}

async function legalTool(env: AppEnv, user: SessionUser, args: Args) {
  need(user.role === "admin" || user.permissions.legal, "Seu usuário não tem acesso ao Jurídico.");
  const wanted = args.situacao === "protocolados" ? "filed" : args.situacao === "todos" ? null : "pending";
  const query = text(args.busca);
  const body = await (await listLegalReferrals(env)).json() as { referrals: Array<Record<string, unknown>> };
  const found = body.referrals.filter((item) => (!wanted || item.status === wanted) && (!query || matches(`${item.contactName ?? ""} ${item.contactPhone ?? ""} ${item.processNumber ?? ""}`, query)));
  const day = (value: unknown) => (typeof value === "string" ? value.slice(0, 10) : null);
  return {
    total: found.length,
    clientes: found.slice(0, 100).map((item) => ({ nome: item.contactName, telefone: item.contactPhone, situacao: item.status === "filed" ? "protocolado" : "aguardando protocolo", encaminhado_em: day(item.createdAt), protocolado_em: item.filedOn ?? null,
      dias_desde_o_encaminhamento: item.status === "filed" ? null : Math.max(0, Math.round((Date.parse(`${manausDate()}T00:00:00Z`) - Date.parse(`${day(item.createdAt)}T00:00:00Z`)) / 86_400_000)),
      responsavel_ajuizamento: item.taskAssigneeName ?? null, contratos: item.contractCount ?? null, numero_processo: item.processNumber ?? null,
      falta_no_cadastro: [!item.contactCpf && "CPF", !item.contactEmail && "e-mail", !item.contactCity && "cidade", !item.contactBank && "banco"].filter(Boolean) })),
  };
}

export async function callOfficeTool(env: AppEnv, user: SessionUser, name: string, args: Args): Promise<unknown> {
  if (name === "tarefas_equipe") return tasksTool(env, user, args);
  if (name === "processos_parados") return stalledTool(env, user, args);
  if (name === "fases_clientes") return phasesTool(env, user, args);
  return legalTool(env, user, args);
}
