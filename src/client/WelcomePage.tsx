import { BriefcaseBusiness, CalendarDays, Gavel, HardDrive, ListTodo, MessageCircle, MessageSquare, Settings, Sparkles, Users, X } from "lucide-react";
import { useState } from "react";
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
    title: "Leads",
    summary: "Todos os contatos classificados automaticamente por interesse (quente/morno/frio).",
    intro: "Visão gerencial de todos os contatos que já conversaram com a Karrer, com classificação automática de interesse e métricas de atendimento por pessoa da equipe.",
    steps: [
      "Use os filtros de período, atendente e classificação para encontrar um lead específico ou fechar um recorte (ex.: só leads quentes da semana).",
      "Clique em um lead para abrir a ficha: histórico completo da conversa, tempo até a primeira resposta e dados de contato.",
      "A classificação (quente/morno/frio) é recalculada automaticamente a cada mensagem recebida, com base no que o cliente está dizendo — você pode sobrescrevê-la manualmente quando o algoritmo errar.",
      "O card 'Tempo médio da primeira resposta' mostra o desempenho da equipe no período filtrado.",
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
      "Envie até 10 documentos por cliente (10 MB cada, 16 MB no total); eles também ficam disponíveis no Google Drive institucional, quando configurado.",
    ],
    allowed: (user) => user.permissions.clients,
  },
  {
    id: "processes",
    icon: BriefcaseBusiness,
    title: "Processos",
    summary: "Cadastro dos processos judiciais e administrativos acompanhados pelo escritório.",
    intro: "Reúne cada processo que o escritório acompanha — judicial ou administrativo — com as partes envolvidas, advogados responsáveis e o histórico de movimentações.",
    steps: [
      "Cadastre um processo pelo número CNJ, ou vincule um já existente diretamente a partir de uma intimação na Central de Intimações.",
      "Cada processo reúne partes (cliente, polo ativo/passivo, representantes), advogados responsáveis e a linha do tempo de movimentações.",
      "Tarefas e compromissos da Agenda podem ficar vinculados a um processo específico, facilitando encontrar tudo relacionado a um caso.",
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
      "Clique em um dia para criar um compromisso avulso, com cliente, conversa e responsável vinculados.",
      "Prazos sugeridos a partir de uma intimação aparecem destacados por cor (crítico, legal, ideal) até serem confirmados pelo advogado.",
      "Abra qualquer compromisso para editar o responsável, mesmo depois de criado.",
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
      "Arraste ou use os botões de ação para mover uma tarefa entre as colunas A fazer, Em andamento e Concluída.",
      "Um aviso aparece em qualquer tela do sistema para quem tem tarefa vencendo ou já vencida.",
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
      "Navegue pelas pastas, envie, renomeie e exclua arquivos diretamente pelo CRM.",
      "Um upload pode ser vinculado a um cliente específico, criando também o registro correspondente no Cadastro de clientes.",
    ],
    allowed: (user) => user.role === "admin",
  },
  {
    id: "activity",
    icon: Settings,
    title: "Atividade da equipe",
    summary: "Histórico de login e tempo de uso de cada módulo por pessoa.",
    intro: "Painel administrativo com o histórico de sessões da equipe: quando cada pessoa entrou, quanto tempo ficou em cada módulo.",
    steps: ["Use o filtro de período e de usuário para conferir o histórico detalhado de sessões, com horário exato de entrada e saída."],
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
      "Acompanhe a saúde da integração com a Z-API (WhatsApp) nesta tela — requisições, falhas e timeouts das últimas 24 horas.",
    ],
    allowed: (user) => user.role === "admin",
  },
];

export function WelcomePage({ user, onNavigate }: { user: User; onNavigate: (view: NavigableView) => void }) {
  const [open, setOpen] = useState<TutorialCard | null>(null);
  const visibleCards: TutorialCard[] = cardDefinitions.filter((card) => card.allowed(user)).map((card) => ({ ...card, allowed: true }));

  return (
    <section className="page welcome-page">
      <header className="welcome-hero">
        <div className="welcome-hero-mark"><Sparkles size={26} /></div>
        <div><span className="eyebrow">Primeiros passos</span><h1>Bem-vindo(a) ao Sistema Karrer</h1><p>Um guia rápido de cada ferramenta liberada para o seu acesso. Clique em qualquer card para abrir o tutorial completo do módulo.</p></div>
      </header>
      <div className="welcome-tip"><MessageSquare size={16} /><span>Dúvidas no dia a dia? Use o <strong>Chat interno da equipe</strong> (ícone "Equipe" na barra lateral) para pedir ajuda a qualquer colega, com menções e envio de prints.</span></div>
      <div className="welcome-grid">
        {visibleCards.map((card) => <button type="button" className="welcome-card" key={card.id} onClick={() => setOpen(card)}>
          <div className="welcome-card-icon"><card.icon size={20} /></div>
          <div className="welcome-card-body">
            <h2>{card.title}</h2>
            <p>{card.summary}</p>
            <span className="welcome-card-cta">Ver tutorial</span>
          </div>
        </button>)}
      </div>
      {open && <TutorialModal card={open} onClose={() => setOpen(null)} onOpenModule={() => { setOpen(null); onNavigate(open.id); }} />}
    </section>
  );
}

function TutorialModal({ card, onClose, onOpenModule }: { card: TutorialCard; onClose: () => void; onOpenModule: () => void }) {
  return <div className="modal-backdrop welcome-tutorial-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <section className="modal-card modal-card-with-header welcome-tutorial-modal" role="dialog" aria-modal="true" aria-label={card.title}>
      <header className="modal-card-header">
        <div className="modal-mark"><card.icon size={20} /></div>
        <div className="modal-card-header-copy"><h2>{card.title}</h2><p>{card.summary}</p></div>
        <button className="modal-close" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
      </header>
      <div className="modal-card-body welcome-tutorial-body">
        <p className="welcome-tutorial-intro">{card.intro}</p>
        <strong className="welcome-tutorial-heading">Passo a passo</strong>
        <ol>{card.steps.map((step) => <li key={step}>{step}</li>)}</ol>
        {card.tips && card.tips.length > 0 && <>
          <strong className="welcome-tutorial-heading">Dicas</strong>
          <ul className="welcome-tutorial-tips">{card.tips.map((tip) => <li key={tip}>{tip}</li>)}</ul>
        </>}
        <div className="modal-actions"><button type="button" className="outline" onClick={onClose}>Fechar</button><button type="button" className="primary" onClick={onOpenModule}>Abrir {card.title}</button></div>
      </div>
    </section>
  </div>;
}
