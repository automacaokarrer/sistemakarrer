import { BookOpenCheck, Gavel, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "./api";
import type { ContestationData, FieldSource, StrategyChoices } from "../worker/contestation-data";
import { evaluateStrategy, type StrategyItem } from "../worker/contestation-strategy";
import { thesisCoverage, type ThesisRow } from "../worker/contestation-theses-core";
import { fieldDef } from "../worker/contestation-data";
import { DEFAULT_MINIMUM_WAGE_CENTS } from "./ContestationCalcPanel";

const GROUPS: Array<[StrategyItem["group"], string]> = [["preliminar", "Preliminares e prejudiciais"], ["merito", "Mérito"], ["pedido", "Pedidos"]];
const STATE_LABEL = { suggested: "Sugerido", not_applicable: "Não se aplica", unknown: "Sem dados" } as const;

/** Estratégia: quais blocos entram na contestação e por quê. Tudo é sugestão: o advogado liga e desliga. */
export function ContestationStrategyPanel({ data, onChange, onOpenSource, onOpenLibrary, dirty, busy, onSave }: {
  data: ContestationData; onChange: (strategy: StrategyChoices) => void; onOpenSource: (source: FieldSource) => void; onOpenLibrary: () => void; dirty: boolean; busy: boolean; onSave: () => void;
}) {
  const [theses, setTheses] = useState<ThesisRow[] | null>(null);
  const [loadError, setLoadError] = useState("");
  useEffect(() => {
    let alive = true;
    api<unknown>("/api/contestation-theses").then((result) => {
      const list = (result as { theses?: unknown })?.theses;
      if (!alive) return;
      if (!Array.isArray(list)) setLoadError("Não foi possível ler a biblioteca de teses.");
      else setTheses(list as ThesisRow[]);
    }).catch((reason) => { if (alive) setLoadError(reason instanceof Error ? reason.message : "Não foi possível ler a biblioteca de teses."); });
    return () => { alive = false; };
  }, []);

  const strategy = data.strategy ?? { overrides: {}, settlement: null };
  const wage = data.calc?.minimumWageCents ?? DEFAULT_MINIMUM_WAGE_CENTS;
  const items = evaluateStrategy({ ...data, strategy }, { minimumWageCents: wage });
  const rite = (() => { const value = data.fields["processo.rito"]?.value; return typeof value === "string" ? value : null; })();
  const empreendimento = (() => { const value = data.fields["partes.empreendimento"]?.value; return typeof value === "string" ? value : null; })();
  const included = items.filter((item) => item.included);
  const withoutReviewed = theses ? included.filter((item) => thesisCoverage(theses, item.key, rite, empreendimento).kind !== "reviewed") : [];

  const setChoice = (key: string, next: "on" | "off" | null) => {
    const overrides = { ...strategy.overrides };
    if (next === null) delete overrides[key]; else overrides[key] = next;
    onChange({ ...strategy, overrides });
  };

  return <section className="ia-panel ct-strategy">
    <header><div><span className="ia-step">Passo 4</span><h2><Gavel size={18} /> Estratégia da defesa</h2><small>{included.length} bloco(s) na peça{theses ? ` · ${withoutReviewed.length} sem texto revisado` : ""}</small></div>
      <button type="button" className="outline" onClick={onOpenLibrary}><BookOpenCheck size={14} /> Biblioteca de teses</button></header>
    <p className="ct-note">O sistema sugere cada bloco a partir dos dados conferidos e mostra o motivo. <b>É sugestão: você decide.</b> Só texto revisado por advogado entra na minuta como aprovado; os demais aparecem marcados.</p>
    {loadError && <p className="ct-warning" role="alert">{loadError}</p>}
    {GROUPS.map(([group, title]) => {
      const list = items.filter((item) => item.group === group);
      if (!list.length) return null;
      return <details key={group} className="ct-section" open>
        <summary><strong>{title}</strong><small>{list.filter((item) => item.included).length}/{list.length} na peça</small></summary>
        <ul className="ct-blocks">{list.map((item) => {
          const coverage = theses ? thesisCoverage(theses, item.key, rite, empreendimento) : null;
          return <li key={item.key} className={`ct-block ${item.included ? "on" : "off"}`}>
            <label className="ct-block-toggle"><input type="checkbox" checked={item.included} onChange={(event) => setChoice(item.key, event.target.checked === (item.state === "suggested") ? null : event.target.checked ? "on" : "off")} aria-label={`Incluir na peça: ${item.title}`} /><span /></label>
            <div className="ct-block-body">
              <div className="ct-block-head"><strong>{item.title}</strong><em className={`ct-state ${item.state}`}>{STATE_LABEL[item.state]}</em>
                {item.override && <button type="button" className="ct-reset" onClick={() => setChoice(item.key, null)} title="Voltar à sugestão do sistema"><RotateCcw size={11} /> ajustado por você</button>}</div>
              <p className="ct-reason">{item.reason}</p>
              <div className="ct-block-meta">
                {item.evidence.map((key) => { const source = data.fields[key]?.source; return source ? <button key={key} type="button" className="ct-source" onClick={() => onOpenSource(source)} title={fieldDef(key)?.label}>{fieldDef(key)?.label ?? key}{source.page ? ` · p. ${source.page}` : ""}</button> : null; })}
                {item.included && coverage && (coverage.kind === "reviewed"
                  ? <span className="ct-cov ok">Texto revisado (v{coverage.row.version}){coverage.row.reviewedByName ? ` por ${coverage.row.reviewedByName}` : ""}</span>
                  : coverage.kind === "draft" ? <span className="ct-cov warn">Texto em rascunho: entra na minuta marcado</span>
                  : <span className="ct-cov bad">Sem texto na biblioteca</span>)}
              </div>
            </div>
          </li>;
        })}</ul>
      </details>;
    })}
    <details className="ct-section" open>
      <summary><strong>Proposta de acordo</strong><small>{strategy.settlement ? "preenchida" : "em branco"}</small></summary>
      <div className="ct-calc-body">
        <label className="ct-settlement"><span>Texto da proposta (você escreve; o sistema não decide a proposta nem o percentual)</span>
          <textarea rows={4} maxLength={2000} value={strategy.settlement ?? ""} placeholder="Deixe em branco para a peça não trazer proposta." onChange={(event) => onChange({ ...strategy, settlement: event.target.value.trim() ? event.target.value : null })} /></label>
        <small className="ct-note">O percentual de retenção fica no passo Cálculo, em “Restituição”.</small>
      </div>
    </details>
    <div className="ia-editor-actions ct-actions">
      <button type="button" className="primary" disabled={!dirty || busy} onClick={onSave}>{dirty ? "Salvar estratégia e correções" : "Nada a salvar"}</button>
      {dirty && <small className="ia-muted">As escolhas só ficam gravadas depois de salvar.</small>}
    </div>
  </section>;
}
