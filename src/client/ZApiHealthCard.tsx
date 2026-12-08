import { Activity, CheckCircle2, ChevronDown, Clock3, Contact, Download, Image, MapPin, MessageSquare, Pencil, PhoneCall, Radio, Search, Send, Trash2, UserCheck, UserRound, XCircle, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { ZApiHealth } from "./types";
import "./zapi-health.css";

type Group = "mensagens" | "midia" | "contatos" | "instancia";

/** O que cada operação registrada no log da Z-API faz, em português. */
const OPERATIONS: Record<string, { label: string; description: string; group: Group; icon: LucideIcon }> = {
  send_text: { label: "Enviar texto", description: "Mensagens de texto enviadas pelo CRM (atendimento, avisos e respostas automáticas).", group: "mensagens", icon: MessageSquare },
  edit_text: { label: "Editar mensagem", description: "Correção de uma mensagem de texto já enviada.", group: "mensagens", icon: Pencil },
  delete_message: { label: "Apagar mensagem", description: "Mensagem apagada para todos no WhatsApp.", group: "mensagens", icon: Trash2 },
  send_location: { label: "Enviar localização", description: "Localização enviada ao cliente.", group: "mensagens", icon: MapPin },
  send_contact: { label: "Enviar contato", description: "Cartão de contato (vCard) enviado ao cliente.", group: "mensagens", icon: Contact },
  send_media: { label: "Enviar mídia", description: "Arquivos enviados pelo CRM: foto, vídeo, áudio ou documento (PDF, contrato).", group: "midia", icon: Image },
  receive_media: { label: "Receber mídia", description: "Download de foto, áudio ou documento que o cliente mandou, para guardar no CRM.", group: "midia", icon: Download },
  contact_lookup: { label: "Buscar nome do contato", description: "Consulta o nome salvo no WhatsApp quando chega mensagem de um número novo.", group: "contatos", icon: Search },
  phone_exists: { label: "Conferir número no WhatsApp", description: "Verifica se o número tem WhatsApp antes de enviar.", group: "contatos", icon: PhoneCall },
  profile_picture: { label: "Foto de perfil (consulta direta)", description: "1ª tentativa de buscar a foto de perfil do contato.", group: "contatos", icon: UserRound },
  profile_picture_chat: { label: "Foto de perfil (pela conversa)", description: "2ª tentativa: busca a foto pelos dados da conversa (também usada para grupos).", group: "contatos", icon: UserCheck },
  profile_picture_contact: { label: "Foto de perfil (pela agenda)", description: "3ª tentativa: busca a foto pelos dados do contato salvo.", group: "contatos", icon: UserCheck },
  profile_picture_media: { label: "Baixar foto de perfil", description: "Download da imagem da foto encontrada, para mostrar no CRM.", group: "contatos", icon: Image },
  status: { label: "Status da instância", description: "Verificação automática se o número está conectado ao WhatsApp.", group: "instancia", icon: Radio },
};
const GROUPS: Array<{ id: Group; label: string }> = [
  { id: "mensagens", label: "Mensagens" },
  { id: "midia", label: "Mídia" },
  { id: "contatos", label: "Contatos e fotos de perfil" },
  { id: "instancia", label: "Instância" },
];
const OUTCOME: Record<string, { label: string; tone: "ok" | "bad" | "warn" }> = {
  accepted: { label: "Aceita", tone: "ok" },
  provider_rejected: { label: "Recusada pela Z-API", tone: "bad" },
  timeout: { label: "Sem resposta (tempo esgotado)", tone: "warn" },
  network_error: { label: "Falha de rede", tone: "bad" },
};

function describe(operation: string) {
  return OPERATIONS[operation] ?? { label: operation.replace(/[_-]+/g, " ").replace(/^./, (letter) => letter.toUpperCase()), description: "Chamada à Z-API registrada pelo sistema.", group: "instancia" as Group, icon: Activity };
}
function time(value: string): string {
  const date = new Date(value.endsWith("Z") || value.includes("+") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR", { timeZone: "America/Manaus", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}
function ms(value: number | null | undefined): string {
  if (value === null || value === undefined) return "—";
  return value >= 1000 ? `${(value / 1000).toFixed(1).replace(".", ",")} s` : `${value} ms`;
}

export function ZApiHealthCard({ health, error }: { health: ZApiHealth | null; error: string }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!health) return <div className="card zapi-health-card zh-card"><header className="zh-head"><div><span className="eyebrow">Integração operacional</span><h2>Saúde da Z-API</h2></div></header><p className="zapi-health-empty">{error || "Carregando diagnóstico da integração..."}</p></div>;
  const { last24h } = health;
  const rate = last24h.requests ? Math.round((last24h.accepted / last24h.requests) * 1000) / 10 : 100;
  const operations = Object.entries(health.byOperation).map(([operation, metric]) => ({ operation, metric, info: describe(operation) }));
  return <div className="card zapi-health-card zh-card">
    <header className="zh-head">
      <div><span className="eyebrow">Integração operacional</span><h2>Saúde da Z-API</h2><p>Tudo o que o CRM pediu à Z-API nas últimas 24 horas, por tipo. Consulta somente leitura; nada é enviado por esta tela.</p></div>
      <span className={`zh-pill ${health.ok ? "ok" : "warn"}`}><i />{health.ok ? "Conectada" : health.connected ? "Celular sem conexão" : "Desconectada"}</span>
    </header>
    <div className="zh-stats">
      <div className="zh-stat"><Send size={16} /><div><strong>{last24h.requests.toLocaleString("pt-BR")}</strong><span>chamadas em 24h</span></div></div>
      <div className="zh-stat ok"><CheckCircle2 size={16} /><div><strong>{rate.toLocaleString("pt-BR")}%</strong><span>de sucesso ({last24h.accepted.toLocaleString("pt-BR")} aceitas)</span></div></div>
      <div className={`zh-stat${last24h.failures ? " bad" : ""}`}><XCircle size={16} /><div><strong>{last24h.failures}</strong><span>falhas</span></div></div>
      <div className={`zh-stat${last24h.timeouts ? " warn" : ""}`}><Clock3 size={16} /><div><strong>{last24h.timeouts}</strong><span>sem resposta (timeout)</span></div></div>
    </div>
    {GROUPS.map((group) => {
      const items = operations.filter((item) => item.info.group === group.id).sort((a, b) => b.metric.requests - a.metric.requests);
      if (!items.length) return null;
      return <section className="zh-group" key={group.id} aria-label={group.label}>
        <h3>{group.label}</h3>
        <div className="zh-grid">{items.map(({ operation, metric, info }) => {
          const Icon = info.icon;
          const success = metric.requests ? Math.round((metric.accepted / metric.requests) * 100) : 100;
          const expanded = open === operation;
          return <article className={`zh-op${metric.failures ? " has-fail" : ""}${expanded ? " open" : ""}`} key={operation}>
            <button type="button" className="zh-op-main" onClick={() => setOpen(expanded ? null : operation)} aria-expanded={expanded} aria-label={`${info.label}: ver as últimas chamadas`}>
              <span className="zh-op-icon"><Icon size={17} /></span>
              <span className="zh-op-text"><strong>{info.label}</strong><small>{info.description}</small></span>
              <ChevronDown size={16} className="zh-chevron" />
            </button>
            <div className="zh-op-metrics">
              <span><b>{metric.requests.toLocaleString("pt-BR")}</b> chamadas</span>
              <span className={success >= 98 ? "ok" : success >= 90 ? "warn" : "bad"}><b>{success}%</b> sucesso</span>
              {metric.failures > 0 && <span className="bad"><b>{metric.failures}</b> falhas</span>}
              {metric.timeouts > 0 && <span className="warn"><b>{metric.timeouts}</b> timeouts</span>}
              <span><b>{ms(metric.avgLatencyMs)}</b> em média</span>
            </div>
            <div className="zh-bar" aria-hidden="true"><i style={{ width: `${success}%` }} /></div>
            {expanded && <div className="zh-recent">
              <strong>Últimas chamadas</strong>
              {metric.recent?.length ? <ul>{metric.recent.map((call, index) => { const outcome = OUTCOME[call.outcome] ?? { label: call.outcome, tone: "warn" as const }; return <li key={`${call.at}-${index}`}><time>{time(call.at)}</time><span className={`zh-outcome ${outcome.tone}`}>{outcome.label}</span><span>{call.httpStatus ? `HTTP ${call.httpStatus}` : call.errorCode ?? "—"}</span><span>{ms(call.latencyMs)}</span></li>; })}</ul> : <p>Sem detalhes das chamadas recentes.</p>}
            </div>}
          </article>;
        })}</div>
      </section>;
    })}
    {!operations.length && <p className="zapi-health-empty">Nenhuma chamada à Z-API nas últimas 24 horas.</p>}
  </div>;
}
