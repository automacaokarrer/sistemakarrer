import { Bot, Code2, Copy, FileText, LoaderCircle, PlugZap, Scale, ShieldCheck, Trash2, UserRound } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import "./mcp.css";

interface McpConnection { id: string; userId: string; userName: string; clientName: string; createdAt: string; lastUsedAt: string | null; allowActions: boolean; mine: boolean }
interface McpInfo { serverUrl: string; connections: McpConnection[]; isAdmin: boolean }

const ANALYSIS_PROMPT = `Quando a Dra. Kariny pedir a análise de uma intimação (ou de todas as do dia), use o conector "Karrer Atendimento":
1. Leia a intimação com ler_intimacao (use consultar_djen_processo com o CNJ para ver o histórico completo no DJEN, se precisar).
2. Explique a decisão do juiz e o que foi determinado, e identifique o prazo (quantos dias, úteis ou corridos).
3. Confirme as datas com calcular_prazo (regras do sistema). Não conte prazo de cabeça.
4. Com "Permitir ações" ligado, registre com sugerir_prazo: ele fica como SUGESTÃO para a Dra. Kariny validar. O prazo no modelo do escritório será definido depois.
5. Pergunte à Dra. Kariny se ela quer que você distribua as tarefas para a equipe. Se sim: listar_equipe → propor_distribuicao_de_tarefas (gera só a prévia) → mostre a prévia e peça autorização expressa → só então executar_distribuicao_de_tarefas. Isso cria as tarefas vinculadas ao processo da intimação e avisa cada responsável no chat interno.
6. Nunca afirme que o prazo é definitivo; indique a conferência no processo.`;

const DAILY_PROMPT = `Todos os dias, às 18h (horário de Manaus), faça a leitura das intimações do escritório pelo conector "Karrer Atendimento" e envie o relatório detalhado à Dra. Kariny.

Passo a passo:
1. Chame intimacoes_do_dia (sem argumentos = hoje) e percorra TODAS as páginas (campo total_de_paginas).
2. Para cada intimação, entenda o que ela é e o que aconteceu usando os campos já prontos: tipo_do_ato, resumo (determinação), trecho_do_processo (em atas de sessão), cliente e cliente_polo, prazo e urgência. Só quando isso não bastar, use ler_intimacao (ou ler_intimacoes, em lote) para ler o teor; textos longos vêm em partes (texto_proximo_offset).
3. Redija o relatório em português, no formato do WhatsApp (*negrito*, sem tabelas). Comece com o título, a data e os totais (total, prioritárias, urgentes, criminais, sem processo vinculado). Depois, nesta ordem: PRIORITÁRIAS (prazo vencido ou em até 1 dia), CRIMINAIS, URGENTES (até 5 dias) e DEMAIS.
4. Para cada intimação informe: número do processo (CNJ), tribunal/órgão, tipo da comunicação, o que aconteceu (1 a 3 frases), a determinação do juízo, o prazo (data e dias restantes; se o texto citar prazo, informe-o), a urgência e a providência sugerida. Destaque as que estão sem processo vinculado.
5. Avise que os prazos são sugestões até a validação jurídica ("prazo_legal_confirmado") e que devem ser conferidos no processo. Nunca invente datas, números ou determinações que não estejam nos dados.
6. Envie com enviar_relatorio_whatsapp. Se não houver intimações no dia, envie um relatório curto dizendo isso.`;

function dateLabel(value: string | null): string {
  if (!value) return "Nunca usada";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function McpTab({ onCopy }: { onCopy: (value: string, label: string) => void }) {
  const [info, setInfo] = useState<McpInfo | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api<McpInfo>("/api/mcp/connections");
      setInfo({ serverUrl: String(result.serverUrl ?? ""), connections: Array.isArray(result.connections) ? result.connections : [], isAdmin: Boolean(result.isAdmin) });
      setError("");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível carregar as conexões."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function toggleActions(connection: McpConnection) {
    const next = !connection.allowActions;
    if (next && !window.confirm(`Permitir que "${connection.clientName}" de ${connection.userName} sugira prazos e distribua tarefas (sempre com prévia e autorização) e avise a equipe no chat interno?`)) return;
    setBusyId(connection.id);
    try { await api(`/api/mcp/connections/${encodeURIComponent(connection.id)}/actions`, { method: "POST", body: JSON.stringify({ allow: next }) }); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível alterar a permissão."); }
    finally { setBusyId(null); }
  }

  async function revoke(connection: McpConnection) {
    if (!window.confirm(`Revogar a conexão "${connection.clientName}" de ${connection.userName}? O aplicativo perde o acesso na hora.`)) return;
    setBusyId(connection.id);
    try { await api(`/api/mcp/connections/${encodeURIComponent(connection.id)}/revoke`, { method: "POST", body: JSON.stringify({}) }); await load(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Não foi possível revogar."); }
    finally { setBusyId(null); }
  }

  const url = info?.serverUrl ?? "";
  const base = url.replace(/\/mcp\/?$/, "");
  const connectors = [
    { name: "Karrer Atendimento", tag: "Geral", url, icon: <PlugZap size={14} />, what: "Intimações, processos, prazos, equipe, números comerciais e relatórios. Para uso do dia a dia no Claude e no Codex." },
    { name: "Karrer Contestação", tag: "Restrito", url: base ? `${base}/mcp/contestacao` : "", icon: <Scale size={14} />, what: "Só as ferramentas da contestação. É o conector da tarefa na nuvem do Claude que o botão Gerar dispara." },
    { name: "Karrer Inicial", tag: "Restrito", url: base ? `${base}/mcp/inicial` : "", icon: <FileText size={14} />, what: "Só as ferramentas da inicial de venda casada: ler os documentos do caso e gravar os dados. Conector da tarefa do agente." },
  ];
  const codexConfig = `[mcp_servers.karrer]\nurl = "${url}"`;
  return <div className="api-hub-content mcp-tab">
    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Extensibilidade</span><h2>MCP — conectar Claude e Codex</h2><p>O Claude e o Codex entram no CRM com a conta de quem autorizar, no navegador. Cada pessoa autoriza com o próprio usuário e o acesso segue as permissões dela. Os conectores restritos servem só às tarefas dos agentes.</p></div><PlugZap size={24} /></header>
      <div className="mcp-url-row"><div><small>Endereço do servidor MCP (conector geral)</small><code>{url || "carregando…"}</code></div><button className="outline" type="button" disabled={!url} onClick={() => onCopy(url, "Endereço MCP")}><Copy size={14} /> Copiar</button></div>
      {error && <p className="mcp-error" role="alert">{error}</p>}
      <div className="mcp-grid" aria-label="Conectores do CRM">
        {connectors.map((connector) => <article className="mcp-connector" key={connector.name}>
          <span className="mcp-tag">{connector.tag}</span>
          <h3>{connector.name}</h3>
          <p>{connector.what}</p>
          <code>{connector.url || "carregando…"}</code>
          <button className="outline" type="button" disabled={!connector.url} onClick={() => onCopy(connector.url, `Endereço ${connector.name}`)}><Copy size={14} /> Copiar endereço</button>
        </article>)}
      </div>
    </section>

    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Claude</span><h2>Conectar o Claude</h2><p>Faça uma vez por conector e por conta do Claude.</p></div><Bot size={24} /></header>
      <ol className="mcp-steps">
        <li>No Claude (claude.ai ou aplicativo), abra <strong>Configurações → Conectores → Adicionar conector personalizado</strong>.</li>
        <li>Dê o nome do conector (por exemplo, <strong>Karrer Atendimento</strong>) e cole o endereço correspondente de um dos cartões acima.</li>
        <li>Clique em <strong>Conectar</strong>. O navegador abre o login do Karrer: entre com o seu usuário e clique em <strong>Autorizar</strong>.</li>
        <li>Para os conectores dos agentes (Contestação e Inicial), ligue <strong>Permitir ações</strong> na conexão abaixo: sem isso o Claude não consegue gravar o resultado no sistema.</li>
        <li>Para o botão Gerar, crie a tarefa na nuvem do Claude só com o conector do agente, ative o gatilho <strong>API</strong> e cadastre a Fire URL e o token em <strong>Secrets → Claude · Tarefas</strong>.</li>
      </ol>
    </section>

    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Codex</span><h2>Conectar o Codex</h2><p>Adicione o servidor ao arquivo de configuração e faça o login pelo navegador.</p></div><Code2 size={24} /></header>
      <ol className="mcp-steps"><li>No arquivo <code>~/.codex/config.toml</code>, inclua o trecho abaixo.</li></ol>
      <div className="mcp-code"><pre>{codexConfig}</pre><button className="outline" type="button" disabled={!url} onClick={() => onCopy(codexConfig, "Configuração do Codex")}><Copy size={14} /> Copiar</button></div>
      <ol className="mcp-steps" style={{ counterReset: "step 1" }}><li>Rode <code>codex mcp login karrer</code>. O navegador abre o login do Karrer; autorize com o seu usuário.</li></ol>
      <p className="mcp-note">Consulte a <a href="https://developers.openai.com/codex/mcp" target="_blank" rel="noreferrer">documentação do Codex</a> se a sua versão usar outro formato.</p>
    </section>

    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Acessos</span><h2>Conexões ativas</h2><p>{info?.isAdmin ? "Como administrador, você vê e pode alterar as conexões de todos." : "Você vê e pode alterar as suas conexões."} «Ações» vêm desligadas: só com elas ligadas o Claude consegue sugerir prazos, distribuir tarefas e gravar o resultado dos agentes.</p></div><ShieldCheck size={24} /></header>
      {!info ? <p className="mcp-note"><LoaderCircle className="spin" size={14} /> Carregando…</p> : info.connections.length === 0 ? <p className="mcp-note">Nenhuma conexão ativa ainda.</p> :
        <ul className="mcp-connections">{info.connections.map((connection) => <li key={connection.id}>
          <UserRound size={18} />
          <span><strong>{connection.clientName}</strong><small>{connection.userName}{connection.mine ? " (você)" : ""} · conectado em {dateLabel(connection.createdAt)} · último uso: {dateLabel(connection.lastUsedAt)}</small></span>
          <button className={`outline mcp-actions-toggle${connection.allowActions ? " on" : ""}`} type="button" aria-pressed={connection.allowActions} disabled={busyId === connection.id} onClick={() => void toggleActions(connection)} title="Permite sugerir prazos, distribuir tarefas e gravar o resultado dos agentes (sempre com prévia e autorização)">{connection.allowActions ? "Ações: ligadas" : "Ações: desligadas"}</button>
          <button className="outline danger" type="button" disabled={busyId === connection.id} onClick={() => void revoke(connection)}><Trash2 size={14} /> Revogar</button>
        </li>)}</ul>}
    </section>

    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Tarefa diária</span><h2>Leitura das intimações e relatório à Dra. Kariny</h2><p>Cole este roteiro em uma tarefa agendada do Claude (todos os dias, 18h de Manaus) com o conector Karrer Atendimento ativo.</p></div><Bot size={24} /></header>
      <div className="mcp-code"><pre>{DAILY_PROMPT}</pre><button className="outline" type="button" onClick={() => onCopy(DAILY_PROMPT, "Roteiro da tarefa diária")}><Copy size={14} /> Copiar roteiro</button></div>
      <h3 className="mcp-subtitle">Análise de intimação e distribuição de tarefas</h3>
      <div className="mcp-code"><pre>{ANALYSIS_PROMPT}</pre><button className="outline" type="button" onClick={() => onCopy(ANALYSIS_PROMPT, "Roteiro de análise")}><Copy size={14} /> Copiar roteiro</button></div>
    </section>

    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Referência</span><h2>Ferramentas disponíveis</h2><p>O que o Claude consegue fazer em cada conector.</p></div><Code2 size={24} /></header>
      <h3 className="mcp-subtitle" style={{ marginTop: 0 }}>Karrer Atendimento (geral)</h3>
      <ul className="mcp-tools">
        <li><code>intimacoes_do_dia</code> — intimações do dia por urgência, com resumo, prazos e texto.</li>
        <li><code>buscar_intimacoes</code> — busca por CNJ, trecho, período, não lidas, criminais ou sem processo.</li>
        <li><code>ler_intimacao</code> e <code>ler_intimacoes</code> — teor completo, prazos e processo vinculado.</li>
        <li><code>consultar_processo</code> e <code>consultar_djen_processo</code> — processos do sistema e consulta ao vivo no DJEN (somente leitura).</li>
        <li><code>calcular_prazo</code> — prazo legal e metas pelas regras do sistema (feriados e dias úteis).</li>
        <li><code>listar_equipe</code>, <code>tarefas_equipe</code>, <code>processos_parados</code>, <code>fases_clientes</code> e <code>juridico_encaminhamentos</code> — visão do escritório, somente leitura.</li>
        <li><code>numeros_comerciais</code> — leads, tráfego, contratos fechados e funil por período.</li>
        <li><code>sugerir_prazo</code> — registra o prazo como sugestão para validação (exige Ações).</li>
        <li><code>propor_distribuicao_de_tarefas</code> e <code>executar_distribuicao_de_tarefas</code> — prévia e execução em 2 passos, com autorização da Dra. Kariny (exige Ações).</li>
        <li><code>enviar_relatorio_whatsapp</code> — relatório somente à Dra. Kariny (máx. 5 por dia por usuário, sem repetir o texto).</li>
      </ul>
      <h3 className="mcp-subtitle">Karrer Inicial (restrito)</h3>
      <ul className="mcp-tools">
        <li><code>inicial_casos</code> — casos e arquivos aguardando leitura.</li>
        <li><code>inicial_ler_arquivo</code> — texto e imagem das páginas do caso (até 6 com imagem, até 20 só texto).</li>
        <li><code>inicial_salvar_dados</code> — dados do cliente, banco, contratos e recortes; uma petição por banco (exige Ações).</li>
      </ul>
      <h3 className="mcp-subtitle">Karrer Contestação (restrito)</h3>
      <ul className="mcp-tools">
        <li><code>contestacao_casos</code> e <code>contestacao_ler_arquivo</code> — casos e documentos do processo.</li>
        <li><code>contestacao_instrucoes</code> e <code>contestacao_ler_modelo</code> — regras e modelos do escritório.</li>
        <li><code>contestacao_salvar_peca</code> — grava a peça inteira para pré-visualização e aprovação (exige Ações).</li>
        <li><code>contestacao_salvar_dados</code>, <code>contestacao_dados_minuta</code>, <code>contestacao_salvar_minuta</code>, <code>contestacao_teses</code> e <code>contestacao_salvar_tese</code> — fluxo por dados e biblioteca de teses.</li>
      </ul>
      <p className="mcp-note">Sem «Ações» ligadas o MCP não altera nada. Com elas, só sugere prazos (validados por advogado), cria tarefas após autorização e grava o resultado dos agentes. Nunca envia mensagens a clientes. Toda chamada fica registrada na auditoria.</p>
    </section>
  </div>;
}
