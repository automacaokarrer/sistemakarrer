import { CheckCircle2, Gavel, Info, LoaderCircle, Pencil, Plus, Power, RefreshCw, Scale, ShieldCheck, Trash2, X } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { ModalShell } from "./ui";
import "./deadline-rules.css";

interface Rule { id: string; actType: string; classLike: string | null; courtLike: string | null; days: number; method: "business" | "calendar"; active: boolean; validated: boolean; notes: string | null; proposal: boolean }

const ACT_LABEL: Record<string, string> = {
  sentenca: "Sentença", acordao: "Acórdão", decisao_monocratica: "Decisão (monocrática ou interlocutória)", despacho: "Despacho", ato_ordinatorio: "Ato ordinatório", intimacao: "Intimação em geral",
};
const isRules = (value: unknown): value is { rules: Rule[] } => Boolean(value && typeof value === "object" && Array.isArray((value as { rules?: unknown }).rules));
const unit = (rule: Pick<Rule, "days" | "method">) => `${rule.days} dia${rule.days === 1 ? "" : "s"} ${rule.method === "business" ? "úteis" : "corridos"}`;

/** Onde a advogada responsável define e valida os prazos que o sistema sugere quando a intimação não traz o prazo. */
export function DeadlineRulesModal({ onClose, onApply }: { onClose: () => void; onApply: () => void }) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState<Rule | "new" | null>(null);
  const [changed, setChanged] = useState(false);

  const load = useCallback(async () => {
    try { const result = await api<unknown>("/api/publications/deadline-rules"); if (isRules(result)) setRules(result.rules); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível carregar as regras."); setRules([]); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function run(key: string, action: () => Promise<unknown>, done: string) {
    setBusy(key); setMessage("");
    try { const result = await action(); if (isRules(result)) setRules(result.rules); setMessage(done); setChanged(true); }
    catch (reason) { setMessage(reason instanceof Error ? reason.message : "Não foi possível concluir."); }
    finally { setBusy(""); }
  }
  const patch = (id: string, body: Record<string, unknown>) => api<unknown>(`/api/publications/deadline-rules/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });
  const active = rules?.filter((rule) => rule.active).length ?? 0;
  const proposals = rules?.filter((rule) => !rule.active && rule.proposal) ?? [];

  return <ModalShell eyebrow="Central de intimações" title="Regras de prazo" subtitle="O que o sistema sugere quando a intimação não informa o prazo." className="action-modal deadline-rules-modal" headerClassName="action-modal-heading" bodyClassName="action-modal-body" icon={<Scale size={20} />} onClose={onClose}>
    <section className="dr-intro">
      <ShieldCheck size={20} />
      <div><strong>Você define, o sistema aplica</strong>
        <p>Muitas intimações (sentença, acórdão, decisão) não trazem o prazo, porque ele vem da lei. Aqui você escolhe, por tipo de ato e órgão, o prazo que deve ser sugerido. <b>Cada regra só vale depois de ativada por você</b>, e a data aparece sempre como <b>sugestão aguardando validação</b>, nunca como prazo confirmado.</p></div>
    </section>

    <div className="dr-toolbar">
      <span><b>{active}</b> regra(s) ativa(s) · <b>{proposals.length}</b> proposta(s) para revisar</span>
      <div>
        {proposals.length > 0 && <button type="button" className="outline" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Ativar as ${proposals.length} propostas? Você confirma que revisou os prazos e a lei citada em cada uma.`)) void run("all", async () => { let last: unknown = null; for (const rule of proposals) last = await patch(rule.id, { active: true }); return last; }, "Propostas ativadas."); }}><CheckCircle2 size={14} /> Ativar todas as propostas</button>}
        <button type="button" className="primary" onClick={() => setEditing("new")}><Plus size={14} /> Nova regra</button>
      </div>
    </div>
    {message && <p className="dr-message" role="status">{message}</p>}
    {changed && <div className="dr-apply"><RefreshCw size={16} /><span>As regras valem para as próximas intimações e para o reprocessamento. Para aplicar às já recebidas:</span><button type="button" className="outline" onClick={onApply}>Reprocessar prazos agora</button></div>}

    {rules === null ? <p className="dr-message"><LoaderCircle className="spin" size={14} /> Carregando…</p> : <ul className="dr-list">{rules.map((rule) => <li key={rule.id} className={`dr-rule${rule.active ? " on" : ""}`}>
      <div className="dr-rule-main">
        <div className="dr-rule-head"><Gavel size={16} /><strong>{ACT_LABEL[rule.actType] ?? rule.actType}</strong>
          <span className={`dr-chip ${rule.active ? "ok" : rule.proposal ? "warn" : "idle"}`}>{rule.active ? "Ativa" : rule.proposal ? "Proposta · não validada" : "Inativa"}</span></div>
        <p className="dr-rule-days">{unit(rule)}</p>
        <p className="dr-rule-where">{rule.courtLike ? <>Órgão contém <code>{rule.courtLike.replace(/%/g, "")}</code></> : "Qualquer órgão"}{rule.classLike ? <> · classe contém <code>{rule.classLike.replace(/%/g, "")}</code></> : null}</p>
        {rule.notes && <p className="dr-rule-notes"><Info size={13} /> {rule.notes}</p>}
      </div>
      <div className="dr-rule-actions">
        <button type="button" className={rule.active ? "outline" : "primary"} disabled={Boolean(busy)} onClick={() => void run(rule.id, () => patch(rule.id, { active: !rule.active }), rule.active ? "Regra desativada." : "Regra ativada.")}>{busy === rule.id ? <LoaderCircle className="spin" size={14} /> : <Power size={14} />} {rule.active ? "Desativar" : "Ativar"}</button>
        <button type="button" className="outline" onClick={() => setEditing(rule)} aria-label="Editar regra"><Pencil size={14} /></button>
        <button type="button" className="outline danger" disabled={Boolean(busy)} aria-label="Apagar regra" onClick={() => { if (window.confirm("Apagar esta regra?")) void run(rule.id, () => api<unknown>(`/api/publications/deadline-rules/${encodeURIComponent(rule.id)}`, { method: "DELETE" }), "Regra apagada."); }}><Trash2 size={14} /></button>
      </div>
    </li>)}</ul>}
    {editing && <RuleForm rule={editing === "new" ? null : editing} onCancel={() => setEditing(null)} onSaved={(next) => { setEditing(null); setRules(next); setChanged(true); setMessage("Regra salva."); }} />}
  </ModalShell>;
}

function RuleForm({ rule, onCancel, onSaved }: { rule: Rule | null; onCancel: () => void; onSaved: (rules: Rule[]) => void }) {
  const [actType, setActType] = useState(rule?.actType ?? "sentenca");
  const [days, setDays] = useState(String(rule?.days ?? 15));
  const [method, setMethod] = useState<"business" | "calendar">(rule?.method ?? "business");
  const [court, setCourt] = useState(rule?.courtLike?.replace(/%/g, "") ?? "");
  const [klass, setKlass] = useState(rule?.classLike?.replace(/%/g, "") ?? "");
  const [notes, setNotes] = useState(rule?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true); setError("");
    const body = { actType, days: Number(days), method, courtLike: court.trim() ? `%${court.trim()}%` : null, classLike: klass.trim() ? `%${klass.trim()}%` : null, notes, ...(rule ? {} : { active: false }) };
    try {
      const result = await api<unknown>(rule ? `/api/publications/deadline-rules/${encodeURIComponent(rule.id)}` : "/api/publications/deadline-rules", { method: rule ? "PATCH" : "POST", body: JSON.stringify(body) });
      if (!isRules(result)) throw new Error("Resposta inesperada ao salvar.");
      onSaved(result.rules);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível salvar."); }
    finally { setBusy(false); }
  }

  return <form className="dr-form" onSubmit={submit} aria-label={rule ? "Editar regra" : "Nova regra"}>
    <header><strong>{rule ? "Editar regra" : "Nova regra"}</strong><button type="button" className="dr-x" onClick={onCancel} aria-label="Fechar"><X size={16} /></button></header>
    <div className="dr-grid">
      <label><span>Tipo de ato</span><select value={actType} onChange={(event) => setActType(event.target.value)}>{Object.entries(ACT_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label><span>Prazo (dias)</span><input type="number" min={1} max={365} value={days} onChange={(event) => setDays(event.target.value)} required /></label>
      <label><span>Contagem</span><select value={method} onChange={(event) => setMethod(event.target.value as "business" | "calendar")}><option value="business">Dias úteis</option><option value="calendar">Dias corridos</option></select></label>
      <label><span>Órgão contém <small>(opcional)</small></span><input value={court} onChange={(event) => setCourt(event.target.value)} placeholder="Ex.: Juizado, Câmara Cível" /></label>
      <label><span>Classe contém <small>(opcional)</small></span><input value={klass} onChange={(event) => setKlass(event.target.value)} placeholder="Ex.: Apelação" /></label>
    </div>
    <label className="dr-wide"><span>Observação <small>(a lei ou o recurso a que se refere)</small></span><input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Ex.: Apelação (CPC, art. 1.009)" maxLength={500} /></label>
    {error && <p className="dr-error" role="alert">{error}</p>}
    <div className="dr-form-actions"><button type="button" className="outline" onClick={onCancel}>Cancelar</button><button type="submit" className="primary" disabled={busy}>{busy ? <LoaderCircle className="spin" size={14} /> : <CheckCircle2 size={14} />} Salvar regra</button></div>
  </form>;
}
