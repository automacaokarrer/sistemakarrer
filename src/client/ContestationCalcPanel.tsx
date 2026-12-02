import { Calculator, Plus, X } from "lucide-react";
import { useState } from "react";
import {
  CalcError, computeDeadline, correctedCauseValue, exceedsJuizado, financialSummary, formatIsoBr, juizadoCeilingCents, restitutionScenarios, splitInstallments,
  type BrokerageMode, type ExtraDay, type Scenario,
} from "../worker/contestation-calc";
import { defaultCalcInputs, type CalcInputs, type ContestationData } from "../worker/contestation-data";
import { centsToInput, parseMoneyToCents } from "./initialPdf";
import { formatBRL } from "../worker/initial-petition-data";

export const DEFAULT_MINIMUM_WAGE_CENTS = 162_100; // valor usado nos modelos do escritório; confirme o vigente
const WEEKDAYS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const weekday = (iso: string) => WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()];

const num = (data: ContestationData, key: string): number | null => { const value = data.fields[key]?.value; return typeof value === "number" ? value : null; };
const text = (data: ContestationData, key: string): string | null => { const value = data.fields[key]?.value; return typeof value === "string" ? value : null; };

function MoneyBox({ label, value, onChange, placeholder = "0,00" }: { label: string; value: number | null; onChange: (cents: number | null) => void; placeholder?: string }) {
  const [raw, setRaw] = useState(centsToInput(value));
  return <label><span>{label}</span><input inputMode="decimal" placeholder={placeholder} value={raw} onChange={(event) => { setRaw(event.target.value); onChange(event.target.value.trim() === "" ? null : parseMoneyToCents(event.target.value)); }} /></label>;
}

function PercentBox({ label, value, onChange }: { label: string; value: number | null; onChange: (bp: number | null) => void }) {
  const [raw, setRaw] = useState(value == null ? "" : String(value / 100).replace(".", ","));
  return <label><span>{label}</span><input inputMode="decimal" placeholder="Ex.: 15" value={raw} onChange={(event) => {
    setRaw(event.target.value);
    const parsed = Number(event.target.value.replace(",", "."));
    onChange(event.target.value.trim() === "" || !Number.isFinite(parsed) || parsed < 0 || parsed > 100 ? null : Math.round(parsed * 100));
  }} /></label>;
}

function IntBox({ label, value, onChange, placeholder }: { label: string; value: number | null; onChange: (value: number | null) => void; placeholder?: string }) {
  const [raw, setRaw] = useState(value == null ? "" : String(value));
  return <label><span>{label}</span><input inputMode="numeric" placeholder={placeholder} value={raw} onChange={(event) => { const digits = event.target.value.replace(/\D/g, ""); setRaw(digits); onChange(digits === "" ? null : Number(digits)); }} /></label>;
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return <div className={`ct-calc-row${strong ? " strong" : ""}`}><span>{label}</span><b>{value}</b></div>;
}

function ScenarioCard({ scenario, installments }: { scenario: Scenario; installments: number | null }) {
  if (!scenario.available) return <article className="ct-scenario off"><h4>{scenario.title}</h4><p>{scenario.reason}</p></article>;
  const parts = installments && scenario.refundCents > 0 ? splitInstallments(scenario.refundCents, installments) : null;
  return <article className="ct-scenario">
    <h4>{scenario.title}</h4>
    <ul>{scenario.deductions.map((item) => <li key={item.label}><span>{item.label}<small>{item.basis}</small></span><b>− {formatBRL(item.cents)}</b></li>)}</ul>
    {scenario.pending.map((item) => <p key={item} className="ct-pending">Pendente: {item}</p>)}
    <Row label="Total descontado" value={formatBRL(scenario.deductedCents)} />
    <Row label="Valor a restituir" value={formatBRL(scenario.refundCents)} strong />
    {parts && <small className="ct-installments">{installments}x de {formatBRL(parts[0])}{parts[parts.length - 1] !== parts[0] ? ` (a última de ${formatBRL(parts[parts.length - 1])})` : ""}</small>}
  </article>;
}

/** Cálculos da contestação: tudo é sugestão do sistema até o advogado validar. O Claude não faz conta. */
export function ContestationCalcPanel({ data, onChange }: { data: ContestationData; onChange: (calc: CalcInputs) => void }) {
  const calc = data.calc ?? defaultCalcInputs();
  const set = (change: Partial<CalcInputs>) => onChange({ ...calc, ...change });
  const rite = text(data, "processo.rito");
  const recess = calc.deadline.recess ?? rite !== "juizado";

  // --- prazo
  const reference = text(data, "citacao.data_ciencia");
  let deadline: ReturnType<typeof computeDeadline> | null = null;
  let deadlineError = "";
  if (reference) { try { deadline = computeDeadline({ referenceDate: reference, mode: calc.deadline.mode, days: calc.deadline.days, countType: "uteis", recess, extraDays: calc.deadline.extraDays }); } catch (reason) { deadlineError = reason instanceof CalcError ? reason.message : "Não foi possível calcular o prazo."; } }
  const setExtra = (list: ExtraDay[]) => set({ deadline: { ...calc.deadline, extraDays: list } });

  // --- valor da causa
  const balance = num(data, "financeiro.saldo_devedor");
  const contractValue = num(data, "contrato.valor_total");
  const base = balance ?? contractValue;
  const requestsCents = data.requests.map((item) => item.valueCents).filter((value): value is number => typeof value === "number");
  const cause = base != null ? correctedCauseValue({ baseCents: base, subsidiaryBaseCents: balance != null && contractValue != null ? contractValue : null, requestsCents }) : null;
  const authorValue = num(data, "processo.valor_causa");
  const wage = calc.minimumWageCents ?? DEFAULT_MINIMUM_WAGE_CENTS;

  // --- quadro financeiro
  let finance: ReturnType<typeof financialSummary> | null = null;
  const financeReference = calc.referenceOn ?? text(data, "processo.data_distribuicao");
  try {
    finance = financialSummary({
      downPaymentCents: num(data, "contrato.entrada"), totalPaidCents: num(data, "financeiro.total_pago"), paidInstallments: num(data, "financeiro.parcelas_pagas"), openInstallments: num(data, "financeiro.parcelas_abertas"),
      totalInstallments: num(data, "contrato.qtd_parcelas"), balanceCents: balance, lateChargesCents: num(data, "financeiro.encargos"), firstOverdueOn: text(data, "financeiro.primeiro_atraso"),
      lastPaymentOn: text(data, "financeiro.ultimo_pagamento"), referenceOn: financeReference, resolutiveDays: 60,
    });
  } catch { finance = null; }

  // --- restituição
  const paid = num(data, "financeiro.total_pago");
  const scenarios = paid != null ? restitutionScenarios({
    paidCents: paid, contractValueCents: contractValue, updatedContractValueCents: calc.restitution.updatedContractValueCents,
    contractualRetentionBp: calc.restitution.contractualBp, arbitratedRetentionBp: calc.restitution.arbitratedBp, brokerageMode: calc.restitution.brokerageMode, brokerageCents: calc.restitution.brokerageCents,
    fruitionMonths: calc.restitution.fruitionMonths, lateChargesCents: calc.restitution.lateChargesCents, taxesCents: calc.restitution.taxesCents,
  }) : null;
  const setRest = (change: Partial<CalcInputs["restitution"]>) => set({ restitution: { ...calc.restitution, ...change } });

  return <section className="ia-panel ct-calc" aria-label="Cálculos da contestação">
    <header><div><span className="ia-step">Passo 4</span><h2><Calculator size={18} /> Cálculo</h2><small>Sugestões do sistema com base nos dados acima. Confira no processo antes de usar na peça.</small></div></header>

    <details className="ct-section" open>
      <summary><strong>Prazo para contestar</strong><small>{deadline ? `até ${formatIsoBr(deadline.due)}` : "pendente"}</small></summary>
      <div className="ct-calc-body">
        <div className="ct-grid">
          <label><span>Como o prazo começa</span><select value={calc.deadline.mode} onChange={(event) => set({ deadline: { ...calc.deadline, mode: event.target.value as CalcInputs["deadline"]["mode"] } })}><option value="next_business_day">Dia útil seguinte à data (juntada, comparecimento)</option><option value="inclusive">A própria data (ex.: leitura eletrônica)</option></select></label>
          <IntBox label="Dias do prazo (úteis)" value={calc.deadline.days} onChange={(value) => set({ deadline: { ...calc.deadline, days: value ?? 15 } })} />
          <label><span>Recesso forense (20/12 a 20/01)</span><select value={calc.deadline.recess === null ? "auto" : calc.deadline.recess ? "sim" : "nao"} onChange={(event) => set({ deadline: { ...calc.deadline, recess: event.target.value === "auto" ? null : event.target.value === "sim" } })}><option value="auto">{rite === "juizado" ? "Padrão do rito: não aplicar" : "Padrão do rito: aplicar"}</option><option value="sim">Aplicar</option><option value="nao">Não aplicar</option></select></label>
          <div className="ct-ref"><span>Data de referência</span><b>{reference ? formatIsoBr(reference) : "Não informada"}</b>{!reference && <small className="ct-pending">Preencha “Data do recebimento / juntada” na seção Citação.</small>}</div>
        </div>
        <div className="ct-extra">
          <strong>Dias sem expediente do juízo (feriado local, suspensão, semana da conciliação)</strong>
          {calc.deadline.extraDays.map((item, index) => <div key={index} className="ct-extra-row">
            <input type="date" aria-label={`Início do período ${index + 1}`} value={item.from} onChange={(event) => setExtra(calc.deadline.extraDays.map((row, position) => position === index ? { ...row, from: event.target.value, to: row.to < event.target.value ? event.target.value : row.to } : row))} />
            <input type="date" aria-label={`Fim do período ${index + 1}`} value={item.to} onChange={(event) => setExtra(calc.deadline.extraDays.map((row, position) => position === index ? { ...row, to: event.target.value } : row))} />
            <select aria-label={`Tipo do período ${index + 1}`} value={item.kind} onChange={(event) => setExtra(calc.deadline.extraDays.map((row, position) => position === index ? { ...row, kind: event.target.value as ExtraDay["kind"] } : row))}><option value="suspensao">Suspensão do prazo</option><option value="feriado">Feriado local</option></select>
            <input aria-label={`Motivo do período ${index + 1}`} placeholder="Motivo" value={item.reason} onChange={(event) => setExtra(calc.deadline.extraDays.map((row, position) => position === index ? { ...row, reason: event.target.value } : row))} />
            <button type="button" className="ia-icon-btn" aria-label={`Remover período ${index + 1}`} onClick={() => setExtra(calc.deadline.extraDays.filter((_, position) => position !== index))}><X size={14} /></button>
          </div>)}
          <button type="button" className="outline" onClick={() => { const day = reference ?? new Date().toISOString().slice(0, 10); setExtra([...calc.deadline.extraDays, { from: day, to: day, reason: "", kind: "suspensao" }]); }}><Plus size={14} /> Adicionar período</button>
        </div>
        {deadlineError && <p className="ia-error" role="alert">{deadlineError}</p>}
        {deadline && <div className="ct-result" role="status">
          <Row label="Início da contagem" value={`${formatIsoBr(deadline.start)} (${weekday(deadline.start)})`} />
          <Row label="Último dia para contestar" value={`${formatIsoBr(deadline.due)} (${weekday(deadline.due)})`} strong />
          <small>{deadline.basis}</small>
          {deadline.excluded.length > 0 && <div className="ct-chips" aria-label="Dias excluídos">{deadline.excluded.map((day) => <span key={day.date} title={day.reason}>{formatIsoBr(day.date)} · {day.reason}</span>)}</div>}
          {deadline.warnings.map((warning) => <p key={warning} className="ct-warning">{warning}</p>)}
        </div>}
      </div>
    </details>

    <details className="ct-section" open>
      <summary><strong>Valor da causa e alçada do Juizado</strong><small>{cause ? formatBRL(cause.principalCents) : "pendente"}</small></summary>
      <div className="ct-calc-body">
        {!cause ? <p className="ct-pending">Preencha o valor total do contrato ou o saldo devedor.</p> : <div className="ct-result">
          <Row label={balance != null ? "Saldo devedor" : "Valor do contrato"} value={formatBRL(base ?? 0)} />
          <Row label={`Pedidos indenizatórios com valor (${requestsCents.length})`} value={formatBRL(cause.requestsTotalCents)} />
          <Row label="Valor da causa corrigido (art. 292 do CPC)" value={formatBRL(cause.principalCents)} strong />
          {cause.subsidiaryCents != null && <Row label="Subsidiariamente (valor do contrato + pedidos)" value={formatBRL(cause.subsidiaryCents)} />}
          {authorValue != null && <Row label="Valor atribuído pelo autor" value={`${formatBRL(authorValue)}${authorValue < cause.principalCents ? " — menor: cabe impugnação" : ""}`} />}
          {rite === "juizado" && <>
            <div className="ct-grid"><MoneyBox label="Salário mínimo vigente (R$)" value={calc.minimumWageCents} placeholder={centsToInput(DEFAULT_MINIMUM_WAGE_CENTS)} onChange={(cents) => set({ minimumWageCents: cents })} /></div>
            <Row label="Teto do Juizado (40 salários mínimos)" value={formatBRL(juizadoCeilingCents(wage))} />
            <p className={exceedsJuizado(cause.principalCents, wage) ? "ct-warning" : "ct-ok"}>{exceedsJuizado(cause.principalCents, wage) ? "O valor corrigido ultrapassa o teto: cabe a preliminar de incompetência pelo valor." : "O valor corrigido está dentro do teto do Juizado."}{calc.minimumWageCents == null ? " (Usado o salário mínimo dos modelos: confirme o vigente.)" : ""}</p>
          </>}
        </div>}
      </div>
    </details>

    <details className="ct-section">
      <summary><strong>Quadro financeiro e mora</strong><small>{finance?.overdueDays != null ? `${finance.overdueDays} dias de atraso` : "—"}</small></summary>
      <div className="ct-calc-body">
        <div className="ct-grid"><label><span>Data de referência da mora (ajuizamento ou notificação)</span><input type="date" value={calc.referenceOn ?? ""} onChange={(event) => set({ referenceOn: event.target.value || null })} /><small>{calc.referenceOn ? "" : financeReference ? `Usando a data da distribuição: ${formatIsoBr(financeReference)}` : "Sem data: informe aqui ou a distribuição em Processo."}</small></label></div>
        <div className="ct-result">
          <Row label="Total pago (entrada + parcelas)" value={paid != null ? formatBRL(paid) : "pendente"} />
          <Row label="Parcelas pagas / em aberto / total" value={`${num(data, "financeiro.parcelas_pagas") ?? "?"} / ${num(data, "financeiro.parcelas_abertas") ?? "?"} / ${num(data, "contrato.qtd_parcelas") ?? "?"}`} />
          <Row label="Saldo devedor" value={balance != null ? formatBRL(balance) : "pendente"} />
          <Row label="Encargos de mora" value={num(data, "financeiro.encargos") != null ? formatBRL(num(data, "financeiro.encargos") ?? 0) : "pendente"} />
          <Row label="Último pagamento" value={text(data, "financeiro.ultimo_pagamento") ? formatIsoBr(text(data, "financeiro.ultimo_pagamento") ?? "") : "pendente"} />
          <Row label="Primeira parcela em atraso" value={text(data, "financeiro.primeiro_atraso") ? formatIsoBr(text(data, "financeiro.primeiro_atraso") ?? "") : "pendente"} />
          {finance?.overdueDays != null && <Row label="Dias de atraso até a data de referência" value={`${finance.overdueDays} dias${finance.resolutiveClauseReached ? " — passou de 60 (cláusula resolutiva)" : " — ainda dentro dos 60"}`} strong />}
          {finance?.warnings.map((warning) => <p key={warning} className="ct-warning">{warning}</p>)}
        </div>
      </div>
    </details>

    <details className="ct-section">
      <summary><strong>Restituição: cenários</strong><small>{scenarios ? `${scenarios.filter((item) => item.available).length} de 3 cenários` : "pendente"}</small></summary>
      <div className="ct-calc-body">
        {paid == null ? <p className="ct-pending">Preencha o total pago em Situação financeira.</p> : <>
          <div className="ct-grid">
            <PercentBox label="Retenção da cláusula contratual (%)" value={calc.restitution.contractualBp} onChange={(bp) => setRest({ contractualBp: bp })} />
            <PercentBox label="Percentual arbitrado pelo escritório (%)" value={calc.restitution.arbitratedBp} onChange={(bp) => setRest({ arbitratedBp: bp })} />
            <label><span>Corretagem</span><select value={calc.restitution.brokerageMode} onChange={(event) => setRest({ brokerageMode: event.target.value as BrokerageMode })}><option value="none">Não há / não se aplica</option><option value="paga_a_terceiro">Paga ao corretor (a requerida não recebeu)</option><option value="integrada_ao_preco">Integrada ao preço do lote</option><option value="paga_a_requerida">Paga à requerida</option></select></label>
            <MoneyBox label="Valor da corretagem (R$)" value={calc.restitution.brokerageCents} onChange={(cents) => setRest({ brokerageCents: cents })} />
            <IntBox label="Meses de posse do lote (fruição, art. 32-A)" value={calc.restitution.fruitionMonths} onChange={(value) => setRest({ fruitionMonths: value })} />
            <MoneyBox label="Valor atualizado do contrato (R$)" value={calc.restitution.updatedContractValueCents} placeholder={contractValue != null ? centsToInput(contractValue) : "0,00"} onChange={(cents) => setRest({ updatedContractValueCents: cents })} />
            <MoneyBox label="Encargos moratórios a abater (R$)" value={calc.restitution.lateChargesCents} onChange={(cents) => setRest({ lateChargesCents: cents })} />
            <MoneyBox label="Tributos e tarifas do lote (R$)" value={calc.restitution.taxesCents} onChange={(cents) => setRest({ taxesCents: cents })} />
            <IntBox label="Parcelas do acordo (opcional)" value={calc.installments} onChange={(value) => set({ installments: value && value <= 240 ? value : null })} />
          </div>
          <p className="ct-note">Base: total pago de {formatBRL(paid)}. Percentuais, corretagem e meses de posse são decisões suas: o sistema só calcula.</p>
          <div className="ct-scenarios">{scenarios?.map((item) => <ScenarioCard key={item.id} scenario={item} installments={calc.installments} />)}</div>
          <small className="ct-note">Atualização monetária (índice do contrato) e Selic: ainda não calculadas nesta versão — ficam pendentes até a consulta ao índice oficial.</small>
        </>}
      </div>
    </details>
  </section>;
}

