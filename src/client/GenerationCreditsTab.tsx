import { BellRing, CheckCircle2, Coins, Gauge, LoaderCircle, QrCode, Send, Settings2, UserRound, XCircle } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { brl, type Quota } from "./GenerationQuota";
import "./generation-credits.css";

interface Order { id: string; status: "requested" | "awaiting_payment" | "paid" | "cancelled"; requestedByName: string | null; requestedAt: string; units: number | null; credits: number | null; amountCents: number | null; paidAt: string | null; notes: string | null }
interface Settings { monthlyLimit: number; pixKey: string | null; pixHolder: string | null; defaultUnits: number; defaultAmountCents: number | null; limitInicial: number | null; limitContestacao: number | null; creditPriceCents: number; creditsPerGeneration: number }
interface Package { id: string; credits: number; amountCents: number; position: number; active: number }
interface Recent { id: string; agent: string; caseTitle: string | null; createdAt: string; costMicros: number | null; measuredAt: string | null; discountedAt: string | null; discountReason: string | null }
interface Prices { inputCents: number; cacheWriteCents: number; cacheReadCents: number; outputCents: number; usdBrlCents: number }
interface Usage { measured: number; unmeasured: number; tokens: { input: number; cacheWrite: number; cacheRead: number; output: number; thinking: number; total: number }; costUsd: number; costBrl: number; perPieceBrl: { average: number; min: number; max: number } | null }
interface Overview { status: Quota; settings: Settings; orders: Order[]; byAgent: Array<{ agent: string; n: number }>; byUser: Array<{ name: string; n: number }>; prices: Prices; usage: Usage; recent: Recent[]; packages: Package[] }
const isOverview = (value: unknown): value is Overview => Boolean(value && typeof value === "object" && Array.isArray((value as Overview).orders) && (value as Overview).status);

const STATUS: Record<Order["status"], string> = { requested: "Aguardando você definir o pacote", awaiting_payment: "Aguardando o Pix", paid: "Pago e liberado", cancelled: "Cancelado" };
const AGENT: Record<string, string> = { inicial: "Inicial de venda casada", contestacao: "Contestação e cálculo" };
const when = (value: string) => { const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR", { timeZone: "America/Manaus", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
/** "490,00" ou "490.50" → centavos. */
export function toCents(text: string): number | null {
  const clean = text.trim().replace(/[^\d,.-]/g, "");
  if (!clean) return null;
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const value = Number(normalized);
  return Number.isFinite(value) && value > 0 ? Math.round(value * 100) : null;
}
const centsToText = (cents: number | null | undefined) => (cents ? (cents / 100).toFixed(2).replace(".", ",") : "");

export function GenerationCreditsTab() {
  const [data, setData] = useState<Overview | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    try { const result = await api<unknown>("/api/generation-credits"); if (isOverview(result)) setData(result); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível carregar os créditos."); }
  }, []);
  useEffect(() => { void load(); const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30_000); return () => window.clearInterval(timer); }, [load]);

  async function run(key: string, action: () => Promise<unknown>, done: string) {
    setBusy(key); setMessage("");
    try { const result = await action(); if (isOverview(result)) setData(result); setMessage(done); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível concluir."); }
    finally { setBusy(""); }
  }
  if (!data) return <div className="api-hub-content"><section className="api-hub-panel"><p className="gc-msg"><LoaderCircle className="spin" size={14} /> {message || "Carregando…"}</p></section></div>;
  const { status, settings } = data;
  const open = data.orders.find((order) => order.status === "requested" || order.status === "awaiting_payment");

  return <div className="api-hub-content gc-tab">
    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Gerações</span><h2>Cota do mês e carteira de crédito</h2><p>Cada agente tem a sua cota, que renova todo mês. Acabou a cota, a peça passa a sair da carteira de crédito, que vale para os dois agentes e não expira. Sem cota e sem crédito, o botão Gerar trava.</p></div><Gauge size={24} /></header>
      <div className="gc-stats">
        <div><span>Cota do mês</span><strong>{status.limit}</strong></div>
        <div><span>Usadas em {status.period.split("-").reverse().join("/")}</span><strong>{status.used}</strong></div>
        <div className={status.blocked ? "bad" : ""}><span>Restam</span><strong>{status.remaining}</strong></div>
        <div><span>Carteira</span><strong>{status.creditBalance}</strong><small>créditos · até {status.creditGenerations} peças</small></div>
      </div>
      {(status.agents ?? []).some((item) => item.limit !== null) && <div className="gc-stats">
        {(status.agents ?? []).map((item) => <div key={item.agent} className={item.blocked ? "bad" : ""}>
          <span>{AGENT[item.agent] ?? item.agent}{item.limit === null ? " (limite geral)" : ""}</span>
          <strong>{item.limit === null ? item.used : `${item.used}/${item.limit}`}</strong></div>)}
      </div>}
      {(data.byAgent.length > 0 || data.byUser.length > 0) && <div className="gc-split">
        <div><h3>Por agente</h3>{data.byAgent.map((row) => <p key={row.agent}><span>{AGENT[row.agent] ?? row.agent}</span><b>{row.n}</b></p>)}</div>
        <div><h3>Por pessoa</h3>{data.byUser.map((row) => <p key={row.name}><span><UserRound size={13} /> {row.name}</span><b>{row.n}</b></p>)}</div>
      </div>}
      {message && <p className="gc-msg" role="status">{message}</p>}
    </section>

    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Pedidos</span><h2>Pedidos de crédito</h2><p>Quando o cliente clica em “Avisar o administrador”, você recebe um WhatsApp e o pedido aparece aqui.</p></div><BellRing size={24} /></header>
      {open && <OrderCard order={open} settings={settings} busy={busy} onQuote={(credits, amountCents, notes) => void run(open.id, () => api<unknown>(`/api/generation-credits/orders/${encodeURIComponent(open.id)}/quote`, { method: "POST", body: JSON.stringify({ credits, amountCents, notes }) }), "Cobrança enviada: o Pix já aparece para o cliente.")}
        onPaid={() => { if (window.confirm(`Confirmar que o Pix de ${open.amountCents ? brl(open.amountCents) : "—"} foi recebido? Isso põe +${open.credits ?? 0} créditos na carteira do cliente.`)) void run(open.id, () => api<unknown>(`/api/generation-credits/orders/${encodeURIComponent(open.id)}/paid`, { method: "POST", body: "{}" }), "Pagamento confirmado e crédito liberado."); }}
        onCancel={() => { if (window.confirm("Cancelar este pedido?")) void run(open.id, () => api<unknown>(`/api/generation-credits/orders/${encodeURIComponent(open.id)}/cancel`, { method: "POST", body: "{}" }), "Pedido cancelado."); }} />}
      {!open && <p className="gc-empty"><Coins size={18} /> Nenhum pedido em aberto.</p>}
      {data.orders.filter((order) => order !== open).length > 0 && <ul className="gc-history">{data.orders.filter((order) => order !== open).map((order) => <li key={order.id}>
        <span className={`gc-chip ${order.status}`}>{STATUS[order.status]}</span>
        <strong>{order.credits ? `+${order.credits} créditos` : "—"}{order.amountCents ? ` · ${brl(order.amountCents)}` : ""}</strong>
        <small>{order.requestedByName ?? "Liberação manual"} · {when(order.paidAt ?? order.requestedAt)}{order.notes ? ` · ${order.notes}` : ""}</small></li>)}</ul>}
    </section>

    <PackagesPanel rows={data.packages ?? []} perGeneration={settings.creditsPerGeneration || 7} busy={busy} onSave={(id, payload) => void run(id, () => api<unknown>(`/api/generation-credits/packages/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(payload) }), "Pacote salvo.")} />
    <CostPanel usage={data.usage} prices={data.prices} />
    <RecentPanel rows={data.recent ?? []} busy={busy} onDiscount={(row) => { const voltar = Boolean(row.discountedAt); if (voltar || window.confirm(`Tirar esta geração da conta do mês? O custo continua aparecendo; só a vaga volta.`)) void run(row.id, () => api<unknown>(`/api/generation-credits/usage/${encodeURIComponent(row.id)}/discount`, { method: "POST", body: JSON.stringify({ discount: !voltar }) }), voltar ? "Geração voltou a contar." : "Geração fora da conta do mês."); }} />
    <SettingsPanel settings={settings} busy={busy === "settings"} onSave={(body) => void run("settings", () => api<unknown>("/api/generation-credits/settings", { method: "PUT", body: JSON.stringify(body) }), "Configuração salva.")} />
    <GrantPanel busy={busy === "grant"} onGrant={(credits, amountCents, notes) => void run("grant", () => api<unknown>("/api/generation-credits/grant", { method: "POST", body: JSON.stringify({ credits, amountCents, notes }) }), "Crédito liberado.")} />
  </div>;
}

function OrderCard({ order, settings, busy, onQuote, onPaid, onCancel }: { order: Order; settings: Settings; busy: string; onQuote: (credits: number, amountCents: number, notes: string) => void; onPaid: () => void; onCancel: () => void }) {
  const [units, setUnits] = useState(String(order.credits ?? settings.defaultUnits));
  const [amount, setAmount] = useState(centsToText(order.amountCents ?? settings.defaultAmountCents));
  const [notes, setNotes] = useState(order.notes ?? "");
  const cents = toCents(amount);
  const working = busy === order.id;
  return <article className={`gc-order ${order.status}`} aria-label="Pedido em aberto">
    <header><div><span className={`gc-chip ${order.status}`}>{STATUS[order.status]}</span><strong>{order.requestedByName ?? "Alguém"} pediu mais crédito</strong><small>{when(order.requestedAt)}</small></div></header>
    <form className="gc-form" onSubmit={(event: FormEvent) => { event.preventDefault(); if (cents && Number(units) >= 1) onQuote(Number(units), cents, notes); }}>
      <label><span>Créditos do pacote</span><input type="number" min={1} value={units} onChange={(event) => setUnits(event.target.value)} /><small>{Number(units) > 0 ? `até ${Math.floor(Number(units) / (settings.creditsPerGeneration || 7))} peças` : ""}</small></label>
      <label><span>Valor (R$)</span><input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="490,00" inputMode="decimal" /></label>
      <label className="wide"><span>Observação <small>(opcional)</small></span><input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Ex.: pacote de dezembro" /></label>
      <div className="gc-actions">
        <button type="submit" className="primary" disabled={working || !cents}>{working ? <LoaderCircle className="spin" size={14} /> : <Send size={14} />} {order.status === "requested" ? "Enviar cobrança" : "Atualizar cobrança"}</button>
        {order.status === "awaiting_payment" && <button type="button" className="primary ok" disabled={working} onClick={onPaid}><CheckCircle2 size={14} /> Confirmar Pix recebido</button>}
        <button type="button" className="outline danger" disabled={working} onClick={onCancel}><XCircle size={14} /> Cancelar pedido</button>
      </div>
    </form>
  </article>;
}

function SettingsPanel({ settings, busy, onSave }: { settings: Settings; busy: boolean; onSave: (body: Record<string, unknown>) => void }) {
  const [limit, setLimit] = useState(String(settings.monthlyLimit));
  const [pixKey, setPixKey] = useState(settings.pixKey ?? "");
  const [holder, setHolder] = useState(settings.pixHolder ?? "");
  const [units, setUnits] = useState(String(settings.defaultUnits));
  const [amount, setAmount] = useState(centsToText(settings.defaultAmountCents));
  const [limitInicial, setLimitInicial] = useState(settings.limitInicial === null ? "" : String(settings.limitInicial));
  const [limitContestacao, setLimitContestacao] = useState(settings.limitContestacao === null ? "" : String(settings.limitContestacao));
  const [creditPrice, setCreditPrice] = useState(centsToText(settings.creditPriceCents));
  const [perGeneration, setPerGeneration] = useState(String(settings.creditsPerGeneration));
  const priceCents = toCents(creditPrice) ?? 0;
  const perPiece = priceCents * Number(perGeneration);
  return <section className="api-hub-panel">
    <header><div><span className="eyebrow">Configuração</span><h2>Cota, crédito e Pix</h2><p>A cota renova todo mês; o crédito comprado não expira. A chave Pix só aparece para o cliente depois que você envia a cobrança de um pedido.</p></div><Settings2 size={24} /></header>
    <form className="gc-form" onSubmit={(event: FormEvent) => { event.preventDefault(); onSave({ monthlyLimit: Number(limit), pixKey, pixHolder: holder, defaultUnits: Number(units), defaultAmountCents: toCents(amount), limitInicial: limitInicial.trim() === "" ? null : Number(limitInicial), limitContestacao: limitContestacao.trim() === "" ? null : Number(limitContestacao), creditPriceCents: toCents(creditPrice), creditsPerGeneration: Number(perGeneration) }); }}>
      <label><span>Cota mensal somada (os dois agentes)</span><input type="number" min={0} value={limit} onChange={(event) => setLimit(event.target.value)} /></label>
      <label><span>Cota mensal da Inicial</span><input type="number" min={0} value={limitInicial} onChange={(event) => setLimitInicial(event.target.value)} placeholder="Em branco: usa o limite geral" /></label>
      <label><span>Cota mensal da Contestação</span><input type="number" min={0} value={limitContestacao} onChange={(event) => setLimitContestacao(event.target.value)} placeholder="Em branco: usa o limite geral" /></label>
      <label><span>Preço do crédito (R$)</span><input value={creditPrice} onChange={(event) => setCreditPrice(event.target.value)} placeholder="1,50" inputMode="decimal" /></label>
      <label><span>Créditos por peça</span><input type="number" min={1} value={perGeneration} onChange={(event) => setPerGeneration(event.target.value)} /></label>
      <label><span>Pacote padrão (créditos)</span><input type="number" min={1} value={units} onChange={(event) => setUnits(event.target.value)} /></label>
      <label><span>Valor padrão do pacote (R$)</span><input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Opcional" inputMode="decimal" /></label>
      {perPiece > 0 && <p className="gc-msg wide">Cada peça sai por {(perPiece / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} para o cliente ({perGeneration} créditos × {(priceCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}), em qualquer um dos dois agentes.</p>}
      <label className="wide"><span><QrCode size={12} /> Chave Pix</span><input value={pixKey} onChange={(event) => setPixKey(event.target.value)} placeholder="CPF, CNPJ, e-mail, telefone ou chave aleatória" /></label>
      <label className="wide"><span>Nome do recebedor</span><input value={holder} onChange={(event) => setHolder(event.target.value)} placeholder="Como aparece no Pix" /></label>
      <div className="gc-actions"><button type="submit" className="primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={14} /> : <CheckCircle2 size={14} />} Salvar configuração</button></div>
    </form>
  </section>;
}

function GrantPanel({ busy, onGrant }: { busy: boolean; onGrant: (credits: number, amountCents: number | null, notes: string) => void }) {
  const [units, setUnits] = useState("70");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  return <section className="api-hub-panel">
    <header><div><span className="eyebrow">Liberação manual</span><h2>Liberar crédito direto</h2><p>Para um Pix recebido fora do fluxo ou uma cortesia: libera na hora, sem pedido.</p></div><Coins size={24} /></header>
    <form className="gc-form" onSubmit={(event: FormEvent) => { event.preventDefault(); if (Number(units) >= 1) onGrant(Number(units), toCents(amount), notes); }}>
      <label><span>Créditos</span><input type="number" min={1} value={units} onChange={(event) => setUnits(event.target.value)} /></label>
      <label><span>Valor recebido (R$)</span><input value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="Opcional" inputMode="decimal" /></label>
      <label className="wide"><span>Observação</span><input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Ex.: Pix de 12/12, comprovante conferido" /></label>
      <div className="gc-actions"><button type="submit" className="primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={14} /> : <CheckCircle2 size={14} />} Liberar crédito</button></div>
    </form>
  </section>;
}

/** Custo medido das gerações do mês. Os números vêm da própria tarefa do Claude, que soma o consumo da execução. */
function CostPanel({ usage, prices }: { usage: Usage; prices: Prices }) {
  const [credit, setCredit] = useState("");
  const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const num = (value: number) => value.toLocaleString("pt-BR");
  const average = usage.perPieceBrl?.average ?? 0;
  const creditValue = Number(credit.replace(/\./g, "").replace(",", ".")) || 0;
  return <section className="api-hub-panel">
    <header><div><span className="eyebrow">Custo real</span><h2>Quanto custou cada peça</h2>
      <p>Medido pela própria execução do Claude, não estimado. Geração sem medição não entra na conta — fica à parte, para você saber que falta.</p></div><Gauge size={24} /></header>
    {usage.measured === 0
      ? <p className="gc-empty"><Gauge size={18} /> Nenhuma geração medida ainda neste mês. A medição começa na próxima vez que o agente gerar.</p>
      : <>
        <div className="gc-stats">
          <div><span>Gerações medidas</span><strong>{usage.measured}</strong></div>
          <div className={usage.unmeasured ? "bad" : ""}><span>Sem medição</span><strong>{usage.unmeasured}</strong></div>
          <div><span>Custo do mês</span><strong>{money(usage.costBrl)}</strong></div>
          <div><span>Média por peça</span><strong>{money(average)}</strong></div>
        </div>
        <div className="gc-split">
          <div><h3>Por peça</h3>
            <p><span>Mais barata</span><b>{money(usage.perPieceBrl?.min ?? 0)}</b></p>
            <p><span>Mais cara</span><b>{money(usage.perPieceBrl?.max ?? 0)}</b></p>
            <p><span>Em dólar no mês</span><b>US$ {usage.costUsd.toFixed(2)}</b></p>
          </div>
          <div><h3>Tokens do mês</h3>
            <p><span>Entrada</span><b>{num(usage.tokens.input)}</b></p>
            <p><span>Cache gravado</span><b>{num(usage.tokens.cacheWrite)}</b></p>
            <p><span>Cache lido</span><b>{num(usage.tokens.cacheRead)}</b></p>
            <p><span>Saída (raciocínio: {num(usage.tokens.thinking)})</span><b>{num(usage.tokens.output)}</b></p>
          </div>
        </div>
        <form className="gc-form" onSubmit={(event: FormEvent) => event.preventDefault()}>
          <label><span>Simular crédito (R$)</span><input value={credit} onChange={(event) => setCredit(event.target.value)} placeholder="Ex.: 200,00" inputMode="decimal" /></label>
          <p className="gc-msg">{creditValue > 0 && average > 0
            ? `Com ${money(creditValue)} dá cerca de ${Math.floor(creditValue / average)} peças ao custo médio, ou ${Math.floor(creditValue / (usage.perPieceBrl?.max || average))} se todas saírem no custo da mais cara.`
            : "Informe o valor do crédito para ver quantas peças ele paga, pelo custo medido."}</p>
        </form>
      </>}
    <p className="gc-msg">Preços em vigor: US$ {(prices.inputCents / 100).toFixed(2)} entrada · US$ {(prices.cacheWriteCents / 100).toFixed(2)} cache gravado · US$ {(prices.cacheReadCents / 100).toFixed(2)} cache lido · US$ {(prices.outputCents / 100).toFixed(2)} saída, por milhão de tokens. Câmbio: R$ {(prices.usdBrlCents / 100).toFixed(2)} por dólar.</p>
  </section>;
}

/** Últimas gerações, para o administrador tirar da conta a que saiu errada. O custo dela continua à vista. */
function RecentPanel({ rows, busy, onDiscount }: { rows: Recent[]; busy: string; onDiscount: (row: Recent) => void }) {
  if (!rows.length) return null;
  const money = (micros: number | null) => micros === null ? "sem medição" : (micros / 1_000_000 * 5.4).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  return <section className="api-hub-panel">
    <header><div><span className="eyebrow">Últimas gerações</span><h2>O que entrou na conta</h2>
      <p>Peça que saiu errada não deve consumir vaga do mês. Tire da contagem aqui: o custo em dinheiro continua aparecendo, porque os tokens foram gastos de qualquer jeito.</p></div><Coins size={24} /></header>
    <ul className="gc-history">{rows.map((row) => <li key={row.id}>
      <span className={`gc-chip ${row.discountedAt ? "cancelled" : "paid"}`}>{row.discountedAt ? "Não conta" : "Conta"}</span>
      <strong>{AGENT[row.agent] ?? row.agent}{row.caseTitle ? ` · ${row.caseTitle}` : ""} · {money(row.costMicros)}</strong>
      <small>{when(row.createdAt)}{row.discountReason ? ` · ${row.discountReason}` : ""}</small>
      <button type="button" className="outline" disabled={busy === row.id} onClick={() => onDiscount(row)}>
        {busy === row.id ? <LoaderCircle className="spin" size={13} /> : null} {row.discountedAt ? "Voltar a contar" : "Não contar"}</button>
    </li>)}</ul>
  </section>;
}

/** Pacotes de crédito que o cliente vê quando a cota acaba. Ele vê créditos, preço e a estimativa de peças. */
function PackagesPanel({ rows, perGeneration, busy, onSave }: { rows: Package[]; perGeneration: number; busy: string; onSave: (id: string, body: Record<string, unknown>) => void }) {
  return <section className="api-hub-panel">
    <header><div><span className="eyebrow">Pacotes</span><h2>O que o cliente pode comprar</h2>
      <p>A carteira é única: o crédito comprado vale para os dois agentes e o cliente decide onde gastar. Cada peça consome {perGeneration} créditos. Ele vê créditos, preço e quantas peças aquilo gera — nunca o custo por trás.</p></div><Coins size={24} /></header>
    <div className="gc-packs-group">
      {rows.map((row) => <PackageRow key={row.id} row={row} perGeneration={perGeneration} busy={busy === row.id} onSave={(body) => onSave(row.id, body)} />)}
    </div>
  </section>;
}

function PackageRow({ row, perGeneration, busy, onSave }: { row: Package; perGeneration: number; busy: boolean; onSave: (body: Record<string, unknown>) => void }) {
  const [credits, setCredits] = useState(String(row.credits));
  const [amount, setAmount] = useState(centsToText(row.amountCents));
  const cents = toCents(amount) ?? 0;
  const n = Number(credits);
  const perCredit = n > 0 ? cents / n / 100 : 0;
  const pieces = n > 0 && perGeneration > 0 ? Math.floor(n / perGeneration) : 0;
  const perPiece = pieces > 0 ? cents / pieces / 100 : 0;
  const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  return <form className="gc-form gc-pack-row" onSubmit={(event: FormEvent) => { event.preventDefault(); onSave({ credits: n, amountCents: toCents(amount), active: row.active === 1 }); }}>
    <label><span>Créditos</span><input type="number" min={1} value={credits} onChange={(event) => setCredits(event.target.value)} /></label>
    <label><span>Preço (R$)</span><input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" /></label>
    <p className="gc-msg">{perCredit > 0 ? `${money(perCredit)} por crédito · gera até ${pieces} ${pieces === 1 ? "peça" : "peças"} (${money(perPiece)} a peça)` : "—"}{n % perGeneration === 0 ? "" : ` · sobram ${n % perGeneration} créditos sem uso`}{row.active === 1 ? "" : " · desligado"}</p>
    <div className="gc-actions">
      <button type="submit" className="primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={13} /> : <CheckCircle2 size={13} />} Salvar</button>
      <button type="button" className="outline" disabled={busy} onClick={() => onSave({ credits: n, amountCents: toCents(amount), active: row.active !== 1 })}>{row.active === 1 ? "Desligar" : "Ligar"}</button>
    </div>
  </form>;
}
