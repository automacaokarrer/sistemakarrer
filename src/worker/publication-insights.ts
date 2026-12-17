/**
 * Texto do card da intimação (determinação, providência sugerida, pontos de atenção) montado a partir da análise
 * estruturada + leitura do ato. Funções puras. Nada aqui confirma prazo legal: tudo é sugestão para conferência.
 */
import { summarizeParties } from "./djen-structured";
import { decodeHtmlEntities, summarizeAct } from "./intimacao-analysis";
import { suggestRecursalDeadlines } from "./recursal-rules";
import type { DocumentKind } from "./djen-structured";
import { repairMojibake } from "./text-normalization";

export interface InsightInput {
  text: string;
  cnj: string | null;
  tribunal: string | null;
  courtBody: string | null;
  proceduralClass: string | null;
  partiesJson: string | null;
  analysis: {
    docKind: string; category: string | null; eventName: string | null; clientName: string | null; counterpartyName: string | null;
    deadlineDays: number | null; deadlineMethod: string | null; deadlineMethodExplicit: number; deadlineOn: string | null; deadlineGeneric: number; deadlineOrigin: string | null;
    outcome: string | null; amountsJson: string | null; hearingOn: string | null; hearingTime: string | null; hearingKind: string | null; sessionFrom: string | null; sessionTo: string | null;
  } | null;
}

export interface Insights {
  determination: string | null;
  suggestedAction: string | null;
  attention: string[];
  /** "Cliente × parte contrária" já pronto para o card. */
  parties: { cliente: string | null; contraparte: string | null; ativo: string[]; passivo: string[] } | null;
  outcomeLabel: string | null;
}

const OUTCOME_LABELS: Record<string, string> = {
  procedente: "Pedido julgado procedente", parcialmente_procedente: "Pedido julgado parcialmente procedente", improcedente: "Pedido julgado improcedente",
  extinto: "Processo/execução extinto", homologado: "Acordo/pedido homologado", provido: "Recurso provido", parcialmente_provido: "Recurso parcialmente provido",
  desprovido: "Recurso desprovido (decisão mantida)", nao_conhecido: "Recurso não conhecido",
};

const FAZENDA = /\b(estado d[oea]|munic[ií]pio d[oea]|uni[aã]o\b|fazenda\b|autarquia|defensoria|inss\b|funda[cç][aã]o p[uú]blica)/i;

function clean(value: string): string {
  return repairMojibake(decodeHtmlEntities(value)).replace(/\s+/g, " ").trim();
}

function brDate(value: string): string {
  const [year, month, day] = value.slice(0, 10).split("-");
  return `${day}/${month}/${year}`;
}

function daysLabel(input: NonNullable<InsightInput["analysis"]>): string | null {
  if (input.deadlineDays) return `${input.deadlineDays} ${input.deadlineDays === 1 ? "dia" : "dias"} ${input.deadlineMethod === "calendar" ? "corridos" : "úteis"}`;
  if (input.deadlineOn) return `até ${brDate(input.deadlineOn)}`;
  return null;
}

/** `full`: no detalhe da intimação lê até atas de sessão gigantes; na lista (full=false) a ata não é varrida para não pesar. */
export function buildInsights(input: InsightInput, full = false): Insights {
  const a = input.analysis;
  const text = decodeHtmlEntities(input.text ?? "");
  const kind = (a?.docKind ?? "outros") as DocumentKind;
  const parties = summarizeParties(input.partiesJson);
  const attention: string[] = [];

  // ---- Determinação (o que o tribunal mandou/decidiu)
  let determination: string | null = null;
  if (kind === "ata" && !full) determination = "Ata de sessão de julgamento: abra o inteiro teor para ver o resultado do seu processo.";
  else if (kind === "ata") determination = clean(summarizeAct(text, input.cnj).determination ?? "Ata de sessão: o item deste processo não foi localizado com segurança.");
  else if (a?.eventName && /^Para advogados/i.test(text.trim())) {
    const prazo = daysLabel(a);
    determination = `Movimentação do PJe: ${clean(a.eventName).toLowerCase().replace(/^./, (letter) => letter.toUpperCase())}${prazo ? ` — prazo ${prazo} informado pelo tribunal` : ""}.`;
    // Sessão presencial/videoconferência tem dia único; a virtual tem intervalo.
    if (a.sessionFrom && a.sessionTo) determination = a.sessionTo === a.sessionFrom
      ? `Processo incluído em pauta de julgamento (sessão em ${brDate(a.sessionFrom)}).`
      : `Processo incluído em julgamento eletrônico (sessão virtual de ${brDate(a.sessionFrom)} a ${brDate(a.sessionTo)}).`;
  } else if (text.trim()) {
    const act = summarizeAct(text.slice(0, 60_000), input.cnj);
    determination = act.determination ? clean(act.determination) : null;
  }
  if (a?.outcome && OUTCOME_LABELS[a.outcome]) determination = determination ? `${OUTCOME_LABELS[a.outcome]}. ${determination}` : `${OUTCOME_LABELS[a.outcome]}.`;
  if (determination && determination.length > 700) determination = `${determination.slice(0, 697).replace(/\s+\S*$/, "")}…`;

  // ---- Providência sugerida
  let suggestedAction: string | null = null;
  const recursos = suggestRecursalDeadlines({ docKind: kind, tribunal: input.tribunal, classe: input.proceduralClass, courtBody: input.courtBody });
  const prazo = a ? daysLabel(a) : null;
  switch (a?.category) {
    case "recurso":
      suggestedAction = recursos.length
        ? `Analisar a decisão e decidir sobre o recurso cabível — prazos padrão sugeridos: ${recursos.map((item) => `${item.label.toLowerCase()} (${item.days} dias úteis)`).join("; ")}. Conferir contagem e base legal.`
        : "Analisar a decisão e verificar a medida recursal cabível no prazo legal.";
      break;
    case "diligencia": suggestedAction = `Cumprir a providência determinada${prazo ? ` em ${prazo}` : ""}${a.eventName ? ` (${clean(a.eventName).toLowerCase()})` : ""} e registrar a baixa.`; break;
    case "custas": suggestedAction = `Providenciar o recolhimento das custas/preparo${prazo ? ` em ${prazo}` : ""} e juntar o comprovante.`; break;
    case "defesa": suggestedAction = `Preparar e protocolar a contestação${prazo ? ` em ${prazo}` : ""}.`; break;
    case "audiencia":
      suggestedAction = a.hearingOn
        ? `Preparar a audiência${a.hearingKind ? ` de ${a.hearingKind}` : ""} de ${brDate(a.hearingOn)}${a.hearingTime ? ` às ${a.hearingTime}` : ""}: avisar o cliente e organizar documentos e testemunhas.`
        : "Confirmar no sistema do tribunal a data e a hora da audiência (o DJEN não informou) e avisar o cliente.";
      break;
    case "ciencia": suggestedAction = a.sessionFrom
      ? (a.sessionTo && a.sessionTo !== a.sessionFrom
        ? `Acompanhar o julgamento na sessão virtual (${brDate(a.sessionFrom)} a ${brDate(a.sessionTo)}) e registrar o resultado.`
        : `Acompanhar o julgamento na sessão de ${brDate(a.sessionFrom)} e registrar o resultado.`)
      : "Ciência: sem providência obrigatória; registrar e acompanhar."; break;
    default: suggestedAction = null;
  }

  // ---- Pontos de atenção
  if (a?.deadlineOrigin === "stub") attention.push("O prazo foi informado pelo próprio tribunal na intimação.");
  if (a?.deadlineOrigin === "texto" && a.deadlineDays && !a.deadlineMethodExplicit) attention.push("O texto não diz se o prazo é em dias úteis ou corridos: assumimos dias úteis (regra geral do CPC). Confirmar.");
  if (a?.deadlineGeneric) attention.push("O texto cita apenas “prazo legal” (sem número de dias): conferir o prazo aplicável.");
  if (!a?.deadlineDays && !a?.deadlineOn && recursos.length) attention.push("Não há prazo escrito: os prazos recursais acima são o padrão da lei e não foram validados.");
  if (a?.category === "audiencia" && !a.hearingOn) attention.push("A data da audiência não veio no DJEN; sem ela não há prazo ideal/crítico — conferir no tribunal.");
  if (parties.sigiloso) attention.push("Processo sob sigilo: o DJEN não informa as partes nem o teor; consulte o sistema do tribunal.");
  else if (!a?.counterpartyName && !parties.passivo.length && !parties.ativo.length) attention.push("O DJEN não informou as partes deste processo.");
  else if (!a?.counterpartyName && a?.clientName) attention.push("Parte contrária não informada pelo DJEN.");
  const client = a?.clientName ?? null;
  if ((client && FAZENDA.test(client)) || (!client && FAZENDA.test(parties.ativo.join(" ")))) attention.push("Cliente é ente público: pode haver prazo em dobro (CPC, art. 183). Conferir.");
  if (a?.amountsJson) {
    try {
      const values = (JSON.parse(a.amountsJson) as number[]).slice(0, 3);
      if (values.length) attention.push(`Valores citados no texto: ${values.map((value) => `R$ ${value.toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`).join(", ")}.`);
    } catch { /* ignora valores corrompidos */ }
  }
  if (!attention.length) attention.push("Sem alertas especiais: ainda assim, confira o teor e o prazo no sistema do tribunal.");

  const hasParties = Boolean(client || a?.counterpartyName || parties.total);
  return {
    determination,
    suggestedAction,
    attention,
    parties: hasParties ? { cliente: client, contraparte: a?.counterpartyName ?? null, ativo: parties.ativo, passivo: parties.passivo } : null,
    outcomeLabel: a?.outcome ? OUTCOME_LABELS[a.outcome] ?? null : null,
  };
}
