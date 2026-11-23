import { ArrowRight, ArrowUpRight, BriefcaseBusiness, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Clock3, Gavel, HardDrive, ListTodo, MessageCircle, MessageSquare, MousePointer2, PlayCircle, Settings, Sparkles, Users, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { User } from "./types";

type NavigableView = "chat" | "leads" | "clients" | "processes" | "drive" | "calendar" | "tasks" | "publications" | "settings" | "activity";

interface TutorialCard {
  id: NavigableView;
  icon: typeof MessageCircle;
  title: string;
  summary: string;
  intro: string;
  steps: string[];
  tips?: string[];
  allowed: boolean;
}

const cardDefinitions: Array<Omit<TutorialCard, "allowed"> & { allowed: (user: User) => boolean }> = [
  {
    id: "chat",
    icon: MessageCircle,
    title: "Chat de atendimento",
    summary: "Todas as conversas do WhatsApp institucional, em tempo real.",
    intro: "É a tela principal do dia a dia: cada número que escreve para o WhatsApp da Karrer vira uma conversa aqui, com histórico completo e atualização ao vivo, sem precisar atualizar a página.",
    steps: [
      "Clique em uma conversa na lista à esquerda. Se ninguém mais atendeu ainda, você assume o atendimento automaticamente — isso aparece para toda a equipe.",
      "Use os filtros no topo da lista (Minhas, Não atribuídas, Não lidas, Quentes) para achar rápido o que precisa de atenção.",
      "Dentro da conversa, o botão 'Status do atendimento' muda a etapa do lead (ex.: Aguardando contrato, Contrato assinado); se marcar 'Contrato assinado', aparece a opção de encaminhar para a equipe jurídica automaticamente.",
      "Para anexar algo, use o clipe (documento/imagem) ou o microfone (áudio); também dá para colar um print direto com Ctrl+V.",
      "Toda mensagem mostra o nome de quem respondeu, e avisos no meio da conversa indicam quando alguém assumiu o atendimento de outra pessoa.",
      "Uma mensagem de texto enviada pelo CRM pode ser editada em até 15 minutos e apagada para todos em até 2 dias, pelos botões que aparecem ao passar o mouse sobre ela.",
    ],
    tips: [
      "Etiquetas (coluna de tags no topo da conversa) ajudam a organizar o funil sem mudar a etapa do lead.",
      "O Chat interno da equipe (ícone 'Equipe' na barra lateral) é separado do chat de atendimento — use-o para falar com colegas, nunca aparece para o cliente.",
    ],
    allowed: (user) => user.permissions.chat,
  },
  {
    id: "leads",
    icon: Users,
    title: "Clientes",
    summary: "Leads e cadastros em uma só página: classificação de interesse, ficha completa e documentos.",
    intro: "Visão única de todas as pessoas que já conversaram com a Karrer (uma linha por pessoa, mesmo que tenha falado nos dois números), com classificação automática de interesse, métricas de atendimento e o cadastro completo do cliente.",
    steps: [
      "Quem tem permissão de clientes vê os botões 'Novo cliente', 'Editar cadastro', 'Documentos' e 'Drive completo' na própria página; digitando o CEP, o endereço é preenchido automaticamente.",
      "A busca encontra por nome, telefone, segundo telefone e CPF.",
      "Use os filtros de período, atendente, classificação e horário de entrada para encontrar um lead específico ou fechar um recorte (ex.: só leads quentes da semana).",
      "Clique em um lead para abrir a ficha: histórico completo da conversa, tempo até a primeira resposta e dados de contato.",
      "A classificação (quente/morno/frio) é recalculada automaticamente a cada mensagem recebida, com base no que o cliente está dizendo — você pode sobrescrevê-la manualmente quando o algoritmo errar.",
      "O card 'Tempo médio da primeira resposta' mostra o desempenho da equipe no período filtrado.",
      "Use 'Exportar relatório' para baixar em CSV exatamente a lista que ficou filtrada na tela.",
    ],
    tips: ["Exporte a lista filtrada em CSV quando precisar levar os dados para outra ferramenta ou relatório."],
    allowed: (user) => user.permissions.leads,
  },
  {
    id: "clients",
    icon: Users,
    title: "Cadastro de clientes",
    summary: "Ficha completa de cada cliente, com documentos e endereço.",
    intro: "Cadastro formal do cliente, separado da conversa de WhatsApp — é aqui que ficam CPF, endereço completo e os documentos enviados.",
    steps: [
      "Cadastre um cliente novo ou edite um existente a partir da lista; digitando o CEP, o endereço é preenchido automaticamente.",
      "Contatos que chegaram pelo WhatsApp sem cadastro completo aparecem para você terminar de preencher.",
      "Envie até 10 documentos por vez (10 MB por arquivo e 16 MB no total); eles ficam disponíveis no Google Drive institucional quando a integração estiver configurada.",
      "Na área Documentos, filtre por cliente, baixe, renomeie ou exclua os arquivos já enviados.",
    ],
    allowed: (user) => user.permissions.clients && !user.permissions.leads,
  },
  {
    id: "processes",
    icon: BriefcaseBusiness,
    title: "Processos",
    summary: "Cadastro dos processos judiciais e administrativos acompanhados pelo escritório.",
    intro: "Reúne cada processo que o escritório acompanha — judicial ou administrativo — com as partes envolvidas, advogados responsáveis e o histórico de movimentações.",
    steps: [
      "Cadastre um processo pelo número CNJ, ou vincule um já existente diretamente a partir de uma intimação na Central de Intimações.",
      "Ao cadastrar um recurso, como agravo de instrumento ou agravo interno, selecione o 'Processo principal'. Vários recursos podem apontar para o mesmo processo, formando a relação principal → derivados.",
      "Preencha partes (cliente, polo ativo/passivo e outras), advogados responsáveis, fase, etapa, situação e datas. A origem do cliente também fica registrada, incluindo o nome quando for indicação de pessoa.",
      "O formulário salva um rascunho automaticamente. Se você sair sem concluir, reabra o cadastro para continuar ou descarte o rascunho quando não precisar mais dele.",
      "A ficha reúne linha do tempo de movimentações, tarefas, eventos da Agenda, intimações vinculadas e links para abrir o processo principal ou os recursos relacionados.",
      "Em 'Gerar relatório', filtre por processo, status, fase, etapa, situação, responsável, advogado e período; a prévia e o PDF usam os dados reais carregados do banco.",
    ],
    allowed: (user) => user.permissions.clients || user.permissions.leads || user.role === "admin",
  },
  {
    id: "publications",
    icon: Gavel,
    title: "Central de Intimações",
    summary: "Publicações do DJEN (CNJ) sincronizadas automaticamente, três vezes por dia.",
    intro: "O sistema consulta o DJEN (fonte oficial do CNJ) sozinho, três vezes ao dia, para cada advogado monitorado. Cada publicação nova chega aqui com um resumo preliminar e os prazos já calculados, sempre aguardando confirmação jurídica antes de qualquer data entrar na Agenda.",
    steps: [
      "A lista principal mostra cada intimação com o assunto, o processo, o advogado responsável e os prazos (ideal, crítico e legal) sugeridos.",
      "Abra uma intimação para ver o teor completo, o processo vinculado e as abas de Resumo, Publicação original, Tarefas, Histórico e Agenda e prazos.",
      "'Registrar ciência' marca que alguém já leu e está acompanhando, sem encerrar a demanda.",
      "'Direcionar prazo' é a ação principal: em um único passo, confirma o prazo legal, cria a tarefa com responsável e prioridade, e já envia o compromisso para a Agenda institucional.",
      "'Registrar providência' encerra a demanda, registrando o que foi feito, quando, e o número de protocolo (quando houver).",
      "'Vincular processo' é usado quando o sistema não encontrou o processo sozinho pelo número CNJ.",
      "Quando o texto não traz um prazo identificável, a intimação fica marcada 'Revisão jurídica necessária' — o sistema nunca inventa uma data; cabe ao advogado conferir a publicação original.",
      "A sincronização manual fica disponível para administradores; a rotina automática consulta o DJEN três vezes ao dia e novas publicações podem ser atualizadas pelo botão de atualizar.",
    ],
    tips: [
      "Administradores têm o botão 'Reprocessar prazos não identificados', que roda de novo a extração de prazo nas intimações pendentes sem mexer em nenhum prazo já confirmado.",
      "O sistema usa somente o DJEN como fonte — nenhuma outra base (como Escavador) é consultada.",
    ],
    allowed: (user) => user.permissions.publications || user.role === "admin",
  },
  {
    id: "calendar",
    icon: CalendarDays,
    title: "Agenda",
    summary: "Compromissos e prazos, sincronizados com o Google Calendar institucional.",
    intro: "Grade mensal com todos os compromissos da equipe e os prazos vindos da Central de Intimações, sincronizada com o Google Calendar institucional.",
    steps: [
      "Use Hoje, os botões de mês e Atualizar para navegar pela visão mensal; o filtro de usuário mostra apenas os compromissos da pessoa escolhida.",
      "Clique em um dia ou em 'Novo compromisso' para criar um compromisso com título, local/link, início, fim, cliente, conversa/lead, responsável e descrição.",
      "Prazos sugeridos a partir de uma intimação aparecem destacados por cor (crítico, legal, ideal) até serem confirmados pelo advogado.",
      "Abra qualquer compromisso para conferir o contexto, ajustar o responsável quando permitido, abrir o evento no Google Calendar ou excluí-lo.",
    ],
    allowed: (user) => user.permissions.chat || user.permissions.leads,
  },
  {
    id: "tasks",
    icon: ListTodo,
    title: "Tarefas",
    summary: "Quadro de tarefas da equipe, por status (a fazer, em andamento, concluída).",
    intro: "Quadro estilo kanban para o que a equipe precisa fazer, com prioridade, prazo e responsável — pode nascer avulsa ou direto de uma intimação/compromisso.",
    steps: [
      "Crie uma tarefa avulsa pelo botão no topo, ou direto a partir de uma intimação ou compromisso (já vem com contexto preenchido).",
      "Abra o card para editar título, descrição, prioridade, responsável, prazo, cliente, conversa, processo e link relacionado.",
      "Use os botões do próprio card para mover a tarefa entre 'A fazer', 'Em andamento' e 'Concluir'. A coluna Canceladas também é preservada quando aplicável.",
      "Os cards destacam tarefas atrasadas, criminais e originadas de intimações; a paginação mantém o quadro leve mesmo com muitos registros.",
    ],
    allowed: (user) => user.permissions.chat || user.permissions.leads,
  },
  {
    id: "drive",
    icon: HardDrive,
    title: "Google Drive",
    summary: "Explorador completo dos arquivos institucionais no Drive.",
    intro: "Acesso direto ao Google Drive institucional de dentro do CRM, sem precisar abrir outra aba.",
    steps: [
      "Navegue pelas pastas, pesquise em todo o Drive, filtre por pastas/arquivos, ordene por nome ou atualização e alterne entre lista e grade.",
      "Crie pastas, envie arquivos ou pastas com subpastas, mova itens arrastando um cartão sobre outra pasta, renomeie, visualize, baixe e exclua quando tiver permissão.",
      "No modo Documentos do CRM, selecione um cliente para enviar vários arquivos e manter o catálogo de documentos vinculado ao cadastro.",
    ],
    allowed: (user) => user.role === "admin",
  },
  {
    id: "activity",
    icon: Settings,
    title: "Atividade da equipe",
    summary: "Histórico de login e tempo de uso de cada módulo por pessoa.",
    intro: "Painel administrativo com o histórico de sessões da equipe: quando cada pessoa entrou, quanto tempo ficou em cada módulo.",
    steps: [
      "Use os filtros de período e de usuário para conferir o histórico detalhado de sessões, com horário de entrada, saída e duração.",
      "Compare os resumos por pessoa e o detalhamento diário para entender uso por módulo, páginas acessadas e tempo de operação.",
      "Consulte a paginação quando houver muitos registros; o painel é administrativo e não altera os dados de atendimento.",
    ],
    allowed: (user) => user.role === "admin",
  },
  {
    id: "settings",
    icon: Settings,
    title: "Configurações",
    summary: "Administração de usuários, permissões e integrações.",
    intro: "Área exclusiva do administrador mestre para gerenciar quem acessa o sistema e acompanhar a saúde das integrações.",
    steps: [
      "Crie contas da equipe e defina as permissões de cada uma (Chat, Leads, Clientes, Configurações).",
      "Clique em um usuário para abrir o perfil completo: foto, função, presença e acessos.",
      "Acompanhe a saúde da integração com a Z-API (WhatsApp) nesta tela — requisições aceitas, falhas e timeouts das últimas 24 horas. Esse painel é de acompanhamento; a configuração dos segredos permanece protegida.",
    ],
    allowed: (user) => user.role === "admin",
  },
];

const tutorialMeta: Record<NavigableView, { category: string; duration: string }> = {
  chat: { category: "Atendimento", duration: "4 min" },
  leads: { category: "Relacionamento", duration: "3 min" },
  clients: { category: "Cadastro", duration: "3 min" },
  processes: { category: "Operação jurídica", duration: "4 min" },
  publications: { category: "Monitoramento", duration: "5 min" },
  calendar: { category: "Planejamento", duration: "3 min" },
  tasks: { category: "Execução", duration: "3 min" },
  drive: { category: "Documentos", duration: "3 min" },
  activity: { category: "Gestão", duration: "2 min" },
  settings: { category: "Administração", duration: "4 min" },
};

const illustrationData: Record<NavigableView, { eyebrow: string; headline: string; items: string[] }> = {
  chat: { eyebrow: "Central de atendimento", headline: "Conversas em tempo real", items: ["Fila de contatos", "Filtros do atendimento", "Status e etapa", "Resposta e anexos", "Histórico da equipe", "Editar ou apagar"] },
  leads: { eyebrow: "Visão comercial", headline: "Priorize as oportunidades", items: ["Filtros do funil", "Ficha do lead", "Classificação", "Métricas de resposta", "Exportação CSV"] },
  clients: { eyebrow: "Ficha do cliente", headline: "Dados completos e seguros", items: ["Cadastro e endereço", "Contatos incompletos", "Documentos protegidos", "Catálogo por cliente"] },
  processes: { eyebrow: "Operação jurídica", headline: "Tudo sobre o processo", items: ["Cadastro e CNJ", "Processo principal", "Partes e origem", "Rascunho automático", "Movimentações e vínculos", "Relatório com filtros"] },
  publications: { eyebrow: "Central de intimações", headline: "Do DJEN à providência", items: ["Publicação recebida", "Teor e abas", "Registrar ciência", "Direcionar prazo", "Registrar providência", "Vincular processo", "Revisão jurídica", "Sincronização"] },
  calendar: { eyebrow: "Planejamento da equipe", headline: "Prazos no lugar certo", items: ["Visão mensal", "Novo compromisso", "Prazos sugeridos", "Detalhe e ações"] },
  tasks: { eyebrow: "Quadro de tarefas", headline: "Trabalho em movimento", items: ["Nova tarefa", "Editar contexto", "Mover por status", "Alertas e paginação"] },
  drive: { eyebrow: "Arquivos institucionais", headline: "Documentos sempre à mão", items: ["Pastas e pesquisa", "Upload protegido", "Pré-visualização e ações"] },
  activity: { eyebrow: "Visão administrativa", headline: "Acompanhe a operação", items: ["Histórico de acesso", "Resumo por pessoa", "Uso por módulo"] },
  settings: { eyebrow: "Administração", headline: "Acessos sob controle", items: ["Usuários", "Permissões", "Saúde da integração"] },
};

export function WelcomePage({ user, onNavigate }: { user: User; onNavigate: (view: NavigableView) => void }) {
  const [open, setOpen] = useState<TutorialCard | null>(null);
  const visibleCards: TutorialCard[] = cardDefinitions.filter((card) => card.allowed(user)).map((card) => ({ ...card, allowed: true }));
  const firstCard = visibleCards[0];

  return (
    <section className="page welcome-page">
      <header className="welcome-hero">
        <div className="welcome-hero-main"><div className="welcome-hero-mark"><Sparkles size={26} /><span /></div><div><span className="eyebrow">Primeiros passos</span><h1>Bem-vindo(a) ao Sistema Karrer</h1><p>Aprenda o caminho completo: receba o contato, organize o caso e acompanhe cada próxima ação em um só lugar.</p><div className="welcome-hero-meta"><span><CheckCircle2 size={14} /> {visibleCards.length} módulos liberados</span><span><Clock3 size={14} /> Trilha guiada e prática</span></div></div></div>
        <div className="welcome-hero-actions"><div className="welcome-hero-visual" aria-hidden="true"><span><i /><b>Fluxo recomendado</b></span><div><em /><em /><em /></div></div><button type="button" className="primary welcome-hero-start" disabled={!firstCard} onClick={() => firstCard && setOpen(firstCard)}><PlayCircle size={16} /> Começar tour</button></div>
      </header>
      <div className="welcome-tip"><MessageSquare size={16} /><span>Dúvidas no dia a dia? Use o <strong>Chat interno da equipe</strong> (ícone "Equipe" na barra lateral) para pedir ajuda a qualquer colega, com menções e envio de prints.</span></div>
      <section className="welcome-roadmap" aria-labelledby="welcome-roadmap-title"><div className="welcome-section-heading"><div><span className="eyebrow">Como usar o sistema</span><h2 id="welcome-roadmap-title">Uma trilha simples para começar</h2></div><span className="welcome-section-count">3 movimentos</span></div><div className="welcome-roadmap-grid"><div><span>01</span><div><strong>Receba</strong><p>Converse com o cliente e identifique a oportunidade.</p></div></div><div><span>02</span><div><strong>Organize</strong><p>Complete o cadastro, o processo e os documentos.</p></div></div><div><span>03</span><div><strong>Execute</strong><p>Transforme prazos e demandas em tarefas acompanháveis.</p></div></div></div></section>
      <section aria-labelledby="welcome-modules-title"><div className="welcome-section-heading welcome-modules-heading"><div><span className="eyebrow">Ferramentas liberadas</span><h2 id="welcome-modules-title">Escolha um módulo para aprender</h2></div><span className="welcome-section-count">{visibleCards.length} disponíveis</span></div><div className="welcome-grid">
        {visibleCards.map((card, index) => { const Icon = card.icon; const meta = tutorialMeta[card.id]; const guideWidth = Math.min(92, 28 + card.steps.length * 10); return <button type="button" className={`welcome-card welcome-card-${card.id}`} key={card.id} onClick={() => setOpen(card)}>
          <div className="welcome-card-top"><span className="welcome-card-number">{String(index + 1).padStart(2, "0")}</span><div className="welcome-card-icon"><Icon size={20} /></div><ArrowUpRight className="welcome-card-arrow" size={17} /></div>
          <div className="welcome-card-body"><div className="welcome-card-meta"><span>{meta.category}</span><span><Clock3 size={12} /> {meta.duration}</span></div><h2>{card.title}</h2><p>{card.summary}</p><div className="welcome-card-guide"><span>{card.steps.length} passos guiados</span><span>{guideWidth}% da trilha</span></div><div className="welcome-card-progress"><i style={{ width: `${guideWidth}%` }} /></div><div className="welcome-card-footer"><span>Ver tutorial passo a passo</span><ArrowRight size={14} /></div></div>
        </button>; })}
      </div></section>
      {open && <TutorialModal card={open} onClose={() => setOpen(null)} onOpenModule={() => { setOpen(null); onNavigate(open.id); }} />}
    </section>
  );
}

function TutorialModal({ card, onClose, onOpenModule }: { card: TutorialCard; onClose: () => void; onOpenModule: () => void }) {
  const [stepIndex, setStepIndex] = useState(0);
  const meta = tutorialMeta[card.id];
  const currentStep = card.steps[stepIndex] ?? card.steps[0] ?? "";
  const isLastStep = stepIndex >= card.steps.length - 1;
  const progress = card.steps.length > 0 ? ((stepIndex + 1) / card.steps.length) * 100 : 100;
  useEffect(() => { setStepIndex(0); }, [card.id]);
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowLeft") setStepIndex((value) => Math.max(0, value - 1));
      if (event.key === "ArrowRight") setStepIndex((value) => Math.min(card.steps.length - 1, value + 1));
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [card.steps.length, onClose]);
  const Icon = card.icon;
  return <div className="modal-backdrop welcome-tutorial-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="modal-card modal-card-with-header welcome-tutorial-modal" role="dialog" aria-modal="true" aria-label={card.title}>
      <header className="modal-card-header welcome-tutorial-header">
        <div className="modal-mark"><Icon size={20} /></div>
        <div className="modal-card-header-copy"><span className="welcome-tutorial-kicker">{meta.category} · {meta.duration}</span><h2>{card.title}</h2><p>{card.summary}</p></div>
        <button className="modal-close" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
      </header>
      <div className="modal-card-body welcome-tutorial-body">
        <div className="welcome-tutorial-progress"><div><span>Seu passo a passo</span><strong>Etapa {stepIndex + 1} de {card.steps.length}</strong></div><div className="welcome-tutorial-progress-track" role="progressbar" aria-valuemin={1} aria-valuemax={card.steps.length} aria-valuenow={stepIndex + 1} aria-label={`Etapa ${stepIndex + 1} de ${card.steps.length}`}><span style={{ width: `${progress}%` }} /></div></div>
        <div className="welcome-tutorial-layout"><TutorialIllustration card={card} stepIndex={stepIndex} /><div className="welcome-tutorial-step-panel"><span className="welcome-tutorial-step-label">Passo {String(stepIndex + 1).padStart(2, "0")}</span><h3>{illustrationData[card.id].items[stepIndex % illustrationData[card.id].items.length]}</h3><p>{currentStep}</p><div className="welcome-tutorial-dots" aria-label="Navegar pelas etapas">{card.steps.map((step, index) => <button type="button" key={step} className={index === stepIndex ? "active" : ""} onClick={() => setStepIndex(index)} aria-label={`Ir para o passo ${index + 1}`} aria-current={index === stepIndex ? "step" : undefined}>{index + 1}</button>)}</div></div></div>
        <p className="welcome-tutorial-intro">{card.intro}</p>
        {card.tips && card.tips.length > 0 && <>
          <div className="welcome-tutorial-tips"><strong><CheckCircle2 size={14} /> Dicas para aproveitar melhor</strong><ul>{card.tips.map((tip) => <li key={tip}>{tip}</li>)}</ul></div>
        </>}
        <div className="modal-actions welcome-tutorial-actions"><button type="button" className="outline" onClick={onClose}>Fechar</button><div><button type="button" className="outline" disabled={stepIndex === 0} onClick={() => setStepIndex((value) => Math.max(0, value - 1))}><ChevronLeft size={14} /> Anterior</button>{isLastStep ? <button type="button" className="primary" onClick={onOpenModule}>Abrir {card.title} <ArrowRight size={14} /></button> : <button type="button" className="primary" onClick={() => setStepIndex((value) => Math.min(card.steps.length - 1, value + 1))}>Próximo passo <ChevronRight size={14} /></button>}</div></div>
      </div>
    </section>
  </div>;
}

function TutorialIllustration({ card, stepIndex }: { card: TutorialCard; stepIndex: number }) {
  const Icon = card.icon;
  const visual = illustrationData[card.id];
  return <div className={`welcome-illustration welcome-illustration-${card.id}`} role="img" aria-label={`Ilustração do módulo ${card.title}`}><div className="welcome-illustration-topbar"><span><i /> Karrer</span><Icon size={15} /></div><div className="welcome-illustration-content"><div className="welcome-illustration-heading"><span>{visual.eyebrow}</span><strong>{visual.headline}</strong></div><div className="welcome-illustration-list">{visual.items.map((item, index) => <div className={index === stepIndex % visual.items.length ? "active" : ""} key={item}><span>{index === stepIndex % visual.items.length ? <CheckCircle2 size={13} /> : String(index + 1).padStart(2, "0")}</span><strong>{item}</strong><em /></div>)}</div><div className="welcome-illustration-cursor"><MousePointer2 size={13} /><span>Passo {stepIndex + 1}</span></div></div></div>;
}
