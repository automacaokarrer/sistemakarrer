import { AlertTriangle, BellRing, Check, Copy, Gauge, Hourglass, LoaderCircle, QrCode } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import "./generation-quota.css";

export interface Quota {
  period: string; limit: number; used: number; usedMonthly: number; usedCreditMonth: number; monthlyRemaining: number; remaining: number; blocked: boolean; low: boolean;
  /** Saldo da carteira em CRÉDITOS e quantas peças ele ainda paga (7 créditos por peça). */
  creditBalance: number; creditGenerations: number; creditsPerGeneration: number; creditPriceCents: number;
  order: { id: string; status: "requested" | "awaiting_payment"; requestedAt: string; requestedByName: string | null; units: number | null; credits: number | null; amountCents: number | null } | null;
  pix: { key: string; holder: string | null } | null;
  /** Cota mensal de cada agente; limit em null = os dois somam no mesmo limite geral. */
  agents?: Array<{ agent: "inicial" | "contestacao" | "assessoria"; limit: number | null; used: number; usedQuota: number; credit: number; remaining: number | null; blocked: boolean }>;
  /** Pacotes à venda, em créditos. A carteira é única: o crédito vale para os dois agentes. */
  packages?: Array<{ id: string; credits: number; amountCents: number }>;
}
const isQuota = (value: unknown): value is Quota => Boolean(value && typeof value === "object" && typeof (value as Quota).limit === "number" && typeof (value as Quota).remaining === "number");
export const isQuotaError = (message: string) => /LIMITE DE GERAÇÕES/i.test(message);
export const brl = (cents: number) => (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Saldo de gerações do mês (Inicial + Contestação somadas). Atualiza sozinho a cada 30 s com a aba visível. */
export function useGenerationQuota() {
  const [quota, setQuota] = useState<Quota | null>(null);
  const reload = useCallback(async () => {
    try { const result = await api<unknown>("/api/generation-quota"); if (isQuota(result)) setQuota(result); } catch { /* o painel é opcional */ }
  }, []);
  useEffect(() => {
    void reload();
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void reload(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [reload]);
  return { quota, reload, setQuota };
}

/** Faixa do saldo, o aviso de limite e o pedido de crédito ao administrador. */
export function QuotaPanel({ quota, onChange, agent }: { quota: Quota | null; onChange: (next: Quota) => void; agent?: "inicial" | "contestacao" | "assessoria" }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  if (!quota) return null;
  const own = agent ? (quota.agents ?? []).find((item) => item.agent === agent) : undefined;
  // Com teto por agente, o que vale nesta página é o bloqueio deste agente, não o limite somado.
  const limit = own?.limit ?? quota.limit;
  const used = own?.used ?? quota.used;
  const remaining = own ? (own.remaining ?? quota.remaining) : quota.remaining;
  const blocked = own ? own.blocked : quota.blocked;
  const low = !blocked && remaining > 0 && remaining <= 10;
  const share = Math.min(100, Math.round((used / Math.max(1, limit + quota.creditGenerations)) * 100));
  const tone = blocked ? "bad" : low ? "warn" : "ok";
  const perGeneration = quota.creditsPerGeneration || 7;

  async function request() {
    setBusy(true); setMessage("");
    try {
      const result = await api<unknown>("/api/generation-quota/request", { method: "POST", body: "{}" });
      if (!isQuota(result)) throw new Error("Resposta inesperada ao avisar o administrador.");
      onChange(result);
      setMessage((result as Quota & { notified?: boolean }).notified ? "Administrador avisado no WhatsApp." : "Pedido registrado. O administrador ainda não tem WhatsApp cadastrado: avise-o por outro canal.");
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível avisar o administrador."); }
    finally { setBusy(false); }
  }
  // A carteira é única: todo pacote aparece nas duas páginas, porque o crédito vale para os dois agentes.
  const packs = quota.packages ?? [];
  async function buy(packageId: string) {
    setBusy(true); setMessage("");
    try {
      const result = await api<unknown>("/api/generation-quota/package", { method: "POST", body: JSON.stringify({ packageId }) });
      if (!isQuota(result)) throw new Error("Resposta inesperada ao pedir o pacote.");
      onChange(result);
      setMessage((result as Quota & { notified?: boolean }).notified ? "Pedido enviado. O administrador foi avisado no WhatsApp e o Pix aparece aqui." : "Pedido registrado. Avise o administrador para receber o Pix.");
    } catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível pedir o pacote."); }
    finally { setBusy(false); }
  }
  async function copyPix() { if (!quota?.pix) return; try { await navigator.clipboard.writeText(quota.pix.key); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { /* sem permissão */ } }

  return <section className={`gq-panel ${tone}`} aria-label="Limite de gerações">
    <div className="gq-head">
      <span className="gq-icon">{blocked ? <AlertTriangle size={18} /> : <Gauge size={18} />}</span>
      <div><strong>{blocked ? "Limite de gerações atingido" : "Gerações do mês"}</strong>
        <small>{blocked ? `As ${limit} gerações de ${quota.period.split("-").reverse().join("/")} acabaram e não há crédito extra.` : `${used} usadas · restam ${remaining}${quota.creditGenerations > 0 ? ` (inclui ${quota.creditGenerations} do seu crédito: ${quota.creditBalance} créditos)` : ""}`}</small></div>
      <b className="gq-count">{used}<i>/{limit}</i></b>
    </div>
    <div className="gq-bar" role="progressbar" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)} aria-label="Gerações usadas no mês"><span style={{ width: `${share}%` }} /></div>
    {low && !blocked && <p className="gq-note">Restam poucas gerações. Peça crédito ao administrador antes de acabar.</p>}

    {(blocked || quota.order) && <div className="gq-order">
      {!quota.order && <>
        {packs.length > 0
          ? <><p>Escolha um pacote de créditos para continuar gerando. Cada peça consome {perGeneration} créditos, em qualquer um dos agentes — você decide onde gastar. O administrador recebe o aviso e envia o Pix aqui mesmo.</p>
            <div className="gq-packs">{packs.map((pack) => {
              const pieces = Math.floor(pack.credits / perGeneration);
              return <button key={pack.id} type="button" className="gq-pack" disabled={busy} onClick={() => void buy(pack.id)}>
                <strong>{pack.credits} créditos</strong>
                <span>{brl(pack.amountCents)}</span>
                <small>{pieces === 1 ? "gera 1 peça" : `gera até ${pieces} peças`}</small>
              </button>;
            })}</div></>
          : <><p>Para continuar gerando, peça mais crédito. O administrador recebe o aviso no WhatsApp, define o pacote e envia o Pix.</p>
            <button type="button" className="primary" disabled={busy} onClick={() => void request()}>{busy ? <LoaderCircle className="spin" size={15} /> : <BellRing size={15} />} Avisar o administrador</button></>}
      </>}
      {quota.order?.status === "requested" && <p className="gq-wait"><Hourglass size={16} /> Pedido enviado ao administrador. Assim que ele definir o pacote e o valor, o Pix aparece aqui.</p>}
      {quota.order?.status === "awaiting_payment" && <div className="gq-pay">
        <div><span className="gq-kicker">Pagamento por Pix</span>
          <strong>{quota.order.amountCents ? brl(quota.order.amountCents) : ""} <em>para liberar +{quota.order.credits ?? 0} créditos{quota.order.credits ? ` (até ${Math.floor(quota.order.credits / perGeneration)} peças)` : ""}</em></strong>
          <small>Depois de pagar, a liberação acontece assim que o administrador confirmar o recebimento.</small></div>
        {quota.pix && <div className="gq-pix"><QrCode size={16} /><span><small>Chave Pix{quota.pix.holder ? ` · ${quota.pix.holder}` : ""}</small><code>{quota.pix.key}</code></span>
          <button type="button" className="outline" onClick={() => void copyPix()}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? "Copiada" : "Copiar"}</button></div>}
      </div>}
      {message && <small role="status" className="gq-msg">{message}</small>}
    </div>}
  </section>;
}
