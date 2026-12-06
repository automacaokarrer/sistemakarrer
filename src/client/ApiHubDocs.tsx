import { BookOpen, Bot, CalendarDays, Cable, CheckCircle2, Clock3, Code2, Copy, FolderSync, KeyRound, Network, QrCode, ScrollText, ShieldCheck, Webhook, Wifi } from "lucide-react";

interface WebhookInstance { id: string; name: string; managed: boolean; webhookUrl: string | null; instanceId: string }

/** Rotas de entrada do sistema (sem as chaves, que são individuais e secretas). */
const ROUTES: Array<{ name: string; path: string; method: string; what: string }> = [
  { name: "Z-API · instância do API Hub", path: "/api/webhooks/zapi-hub/{instância}/{chave}", method: "POST", what: "Mensagens recebidas, status de entrega e conexão. A chave individual é validada antes de processar." },
  { name: "Z-API · instância principal (legado)", path: "/api/webhooks/zapi/{chave}", method: "POST", what: "Mantida para o chat e os envios que já existiam." },
  { name: "Google Agenda", path: "/api/webhooks/google-calendar", method: "POST", what: "Avisa o sistema quando a agenda sincronizada muda." },
  { name: "Google Drive", path: "/api/webhooks/google-drive", method: "POST", what: "Avisa o sistema quando arquivos monitorados mudam." },
  { name: "MCP geral (Claude e Codex)", path: "/mcp", method: "POST", what: "Leitura de intimações, processos, prazos e equipe, com login OAuth de cada pessoa." },
  { name: "MCP da Contestação", path: "/mcp/contestacao", method: "POST", what: "Conector restrito que a tarefa do Claude usa para ler o caso e gravar a peça." },
  { name: "MCP da Inicial de venda casada", path: "/mcp/inicial", method: "POST", what: "Conector restrito que a tarefa do Claude usa para ler os documentos e gravar os dados da inicial." },
];

export function WebhooksTab({ instances, onCopy }: { instances: WebhookInstance[]; onCopy: (value: string, label: string) => void }) {
  const managed = instances.filter((instance) => instance.managed);
  return <div className="api-hub-content">
    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Entrada de eventos</span><h2>Webhooks por instância</h2><p>Cada aparelho tem uma URL própria, com chave individual. Cole a URL correspondente no painel da Z-API, em “Ao receber” e “Status da mensagem”, para o Karrer receber as mensagens e as confirmações de entrega.</p></div><Webhook size={24} /></header>
      <div className="api-hub-webhook-list">
        {managed.map((instance) => <div className="api-hub-webhook-row" key={instance.id}>
          <div><strong><Wifi size={15} style={{ verticalAlign: "-2px", marginRight: 6 }} />{instance.name}</strong>
            <small>{instance.webhookUrl ? "URL protegida por chave individual. Não compartilhe." : "URL indisponível até provisionar a chave de cifragem."}</small>
            {instance.webhookUrl && <code className="api-hub-webhook-url">{instance.webhookUrl.replace(/\/[^/]+$/, "/••••••••")}</code>}</div>
          {instance.webhookUrl ? <button className="primary" type="button" onClick={() => onCopy(instance.webhookUrl!, "Webhook URL")}><Copy size={15} /> Copiar URL</button> : <span className="api-hub-badge warning">Indisponível</span>}
        </div>)}
        {!managed.length && <div className="api-hub-empty"><Webhook size={28} /><span>Nenhum webhook gerenciado pelo API Hub.</span><small>A instância principal antiga continua usando o endpoint legado configurado no Worker.</small></div>}
      </div>
    </section>
    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Referência</span><h2>Rotas de entrada do sistema</h2><p>Endereços que recebem eventos e chamadas externas. As chaves não aparecem aqui.</p></div><Network size={24} /></header>
      <div className="api-hub-doc-scroll"><table className="api-hub-doc-table"><thead><tr><th>Origem</th><th>Rota</th><th>Método</th><th>Para quê</th></tr></thead><tbody>
        {ROUTES.map((route) => <tr key={route.path}><td>{route.name}</td><td><code>{route.path}</code></td><td>{route.method}</td><td>{route.what}</td></tr>)}
      </tbody></table></div>
    </section>
  </div>;
}

export function DocsTab() {
  return <div className="api-hub-content">
    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Operação</span><h2>Como o API Hub funciona</h2><p>Tudo o que conecta o Karrer ao mundo externo passa por aqui: WhatsApp (Z-API), Google, Claude e as chaves de cada serviço.</p></div><BookOpen size={24} /></header>
      <div className="api-hub-doc-grid">
        <article><QrCode size={20} /><h3>1. Instâncias e QR Code</h3><p>Cadastre uma instância já criada na Z-API e peça o QR Code. A leitura é feita no WhatsApp do aparelho. O status é verificado ao abrir ou atualizar o Diagnóstico e o Monitor.</p></article>
        <article><KeyRound size={20} /><h3>2. Secrets cifrados</h3><p>Chaves e tokens ficam cifrados no banco e nunca aparecem em texto aberto. Você cria, troca e remove secrets pela tela; o valor atual só aparece quando você pede para revelar.</p></article>
        <article><Webhook size={20} /><h3>3. Webhooks</h3><p>Cada instância recebe uma URL com chave individual. O endpoint valida a chave antes de processar mensagens e eventos. Veja as URLs na aba Webhooks.</p></article>
        <article><Bot size={20} /><h3>4. Tarefas do Claude</h3><p>Cada agente (Contestação e Inicial de venda casada) tem a própria tarefa na nuvem do Claude. A Fire URL e o token ficam em Secrets → Claude · Tarefas e o botão Gerar dispara a tarefa de quem clicou.</p></article>
        <article><Code2 size={20} /><h3>5. MCP</h3><p>O Claude e o Codex entram no CRM com a conta de quem autorizar. Há um conector geral e dois conectores restritos, um por agente, cada um com só as ferramentas necessárias.</p></article>
        <article><ShieldCheck size={20} /><h3>6. Auditoria</h3><p>Chamadas de MCP, gravação de secrets, disparos do botão Gerar e demais operações ficam registradas na auditoria, sem expor credenciais.</p></article>
      </div>
    </section>
    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Agentes</span><h2>Fluxo dos agentes com o Claude</h2><p>Os dois agentes são independentes: cada um tem tarefa, conector e skill próprios.</p></div><Bot size={24} /></header>
      <div className="api-hub-doc-scroll"><table className="api-hub-doc-table"><thead><tr><th>Agente</th><th>Conector</th><th>Skill</th><th>O que acontece</th></tr></thead><tbody>
        <tr><td>Contestação e cálculo</td><td><code>/mcp/contestacao</code></td><td><code>contestacao-karrer</code></td><td>O botão Gerar dispara a tarefa. O Claude lê os documentos do caso, redige a peça inteira e grava no sistema. Você pré-visualiza, aprova e baixa o Word.</td></tr>
        <tr><td>Inicial de venda casada</td><td><code>/mcp/inicial</code></td><td><code>inicial-venda-casada-karrer</code></td><td>O botão Gerar dispara a tarefa. O Claude lê os documentos, localiza o seguro em cada contrato e devolve os dados e os recortes. O sistema monta a petição no timbrado, com o valor da causa calculado. Você pré-visualiza, aprova e gera o PDF.</td></tr>
      </tbody></table></div>
    </section>
    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Segurança</span><h2>Boas práticas</h2><p>Cuidados que mantêm as integrações seguras.</p></div><ShieldCheck size={24} /></header>
      <div className="api-hub-doc-grid">
        <article><KeyRound size={20} /><h3>Troca de credenciais</h3><p>Ao trocar um token, salve o novo valor no cartão do secret. O valor antigo é substituído na hora e o sistema passa a usar o novo.</p></article>
        <article><CheckCircle2 size={20} /><h3>Conferir depois de salvar</h3><p>Depois de trocar uma credencial, abra o Diagnóstico e verifique a instância, ou rode o Gerar de teste do agente correspondente.</p></article>
        <article><FolderSync size={20} /><h3>Sem dados de cliente em secrets</h3><p>Secrets guardam só credenciais e endereços de serviço. Documentos de clientes ficam nos casos de cada agente.</p></article>
        <article><Clock3 size={20} /><h3>Fuso operacional</h3><p>Todos os horários seguem America/Manaus. A agenda, o Google Agenda e os relatórios existentes não são alterados por esta tela.</p></article>
        <article><CalendarDays size={20} /><h3>Atualização automática</h3><p>O Monitor atualiza a cada 15 segundos enquanto a aba estiver aberta. Use Atualizar no topo para forçar uma nova leitura.</p></article>
        <article><Cable size={20} /><h3>Compatibilidade</h3><p>A instância principal antiga permanece disponível como legado, preservando o chat e os envios existentes.</p></article>
      </div>
    </section>
    <section className="api-hub-panel">
      <header><div><span className="eyebrow">Registro</span><h2>Onde ver o que aconteceu</h2><p>Quando algo falhar, comece por aqui.</p></div><ScrollText size={24} /></header>
      <p className="api-hub-doc-copy">Monitor → Atividade recente mostra eventos recebidos e operações do API Hub, com origem, instância e detalhe. O Diagnóstico mostra o estado das instâncias e dos secrets críticos. Nas telas dos agentes, o link “Acompanhar no Claude” abre a execução da tarefa.</p>
    </section>
  </div>;
}
