import { BriefcaseBusiness, CalendarDays, Gavel, HardDrive, ListTodo, MessageCircle, MessageSquare, Settings, Sparkles, Users } from "lucide-react";
import type { User } from "./types";

type NavigableView = "chat" | "leads" | "clients" | "processes" | "drive" | "calendar" | "tasks" | "publications" | "settings" | "activity";

interface TutorialCard {
  id: NavigableView;
  icon: typeof MessageCircle;
  title: string;
  summary: string;
  steps: string[];
  allowed: boolean;
}

export function WelcomePage({ user, onNavigate }: { user: User; onNavigate: (view: NavigableView) => void }) {
  const cards: TutorialCard[] = [
    {
      id: "chat",
      icon: MessageCircle,
      title: "Chat de atendimento",
      summary: "Todas as conversas do WhatsApp institucional, em tempo real.",
      steps: [
        "Abra uma conversa na lista à esquerda; se ninguém atendeu ainda, você assume o atendimento automaticamente.",
        "Cada mensagem enviada mostra o nome de quem respondeu, e avisos no meio da conversa mostram quando alguém assumiu o atendimento de outra pessoa.",
        "Use 'Status do atendimento' no topo para mudar a etapa do lead e, se o contrato foi assinado, encaminhar para a equipe jurídica.",
      ],
      allowed: user.permissions.chat,
    },
    {
      id: "leads",
      icon: Users,
      title: "Leads",
      summary: "Todos os contatos classificados automaticamente por interesse (quente/morno/frio).",
      steps: [
        "Use os filtros de período, atendente e classificação para encontrar um lead específico.",
        "Clique em um lead para ver o histórico completo e o tempo de primeira resposta.",
        "A classificação é recalculada sozinha a cada mensagem recebida; você pode sobrescrevê-la manualmente quando necessário.",
      ],
      allowed: user.permissions.leads,
    },
    {
      id: "clients",
      icon: Users,
      title: "Cadastro de clientes",
      summary: "Ficha completa de cada cliente, com documentos e endereço.",
      steps: [
        "Cadastre ou edite um cliente a partir da lista; o CEP preenche o endereço automaticamente.",
        "Envie até 10 documentos por cliente (10 MB cada); eles ficam disponíveis também no Google Drive, se configurado.",
      ],
      allowed: user.permissions.clients,
    },
    {
      id: "processes",
      icon: BriefcaseBusiness,
      title: "Processos",
      summary: "Cadastro dos processos judiciais e administrativos acompanhados pelo escritório.",
      steps: [
        "Cadastre um processo pelo número CNJ ou vincule um já existente a partir de uma intimação.",
        "Cada processo reúne partes, advogados responsáveis e a linha do tempo de movimentações.",
      ],
      allowed: user.permissions.clients || user.permissions.leads || user.role === "admin",
    },
    {
      id: "publications",
      icon: Gavel,
      title: "Central de Intimações",
      summary: "Publicações do DJEN (CNJ) sincronizadas automaticamente, três vezes por dia.",
      steps: [
        "Toda nova publicação chega sozinha; não é preciso consultar nenhum tribunal manualmente.",
        "Abra uma intimação e use 'Direcionar prazo': em uma única ação você confirma o prazo fatal, escolhe o responsável e o compromisso já entra na Agenda institucional.",
        "'Registrar ciência' marca que alguém já leu, sem encerrar a demanda. 'Registrar providência' encerra, com o que foi feito e o protocolo (se houver).",
        "Use 'Vincular processo' quando a intimação não achou o processo sozinha pelo número CNJ.",
      ],
      allowed: user.permissions.leads || user.role === "admin",
    },
    {
      id: "calendar",
      icon: CalendarDays,
      title: "Agenda",
      summary: "Compromissos e prazos, sincronizados com o Google Calendar institucional.",
      steps: [
        "Clique em um dia para criar um compromisso avulso, com cliente, conversa e responsável vinculados.",
        "Prazos sugeridos a partir de uma intimação aparecem destacados até serem confirmados pelo advogado.",
      ],
      allowed: user.permissions.chat || user.permissions.leads,
    },
    {
      id: "tasks",
      icon: ListTodo,
      title: "Tarefas",
      summary: "Quadro de tarefas da equipe, por status (a fazer, em andamento, concluída).",
      steps: [
        "Crie uma tarefa avulsa ou direto de uma intimação/compromisso, já com responsável e prazo.",
        "Um aviso aparece para quem tem tarefa vencendo ou vencida, em qualquer tela do sistema.",
      ],
      allowed: user.permissions.chat || user.permissions.leads,
    },
    {
      id: "drive",
      icon: HardDrive,
      title: "Google Drive",
      summary: "Explorador completo dos arquivos institucionais no Drive.",
      steps: [
        "Navegue, envie, renomeie e exclua arquivos diretamente pelo CRM.",
        "Um upload pode ser vinculado a um cliente específico, criando também o registro no Cadastro de clientes.",
      ],
      allowed: user.role === "admin",
    },
    {
      id: "activity",
      icon: Settings,
      title: "Atividade da equipe",
      summary: "Histórico de login e tempo de uso de cada módulo por pessoa.",
      steps: ["Use o filtro de período e de usuário para conferir o histórico detalhado de sessões."],
      allowed: user.role === "admin",
    },
    {
      id: "settings",
      icon: Settings,
      title: "Configurações",
      summary: "Administração de usuários, permissões e integrações.",
      steps: [
        "Crie contas da equipe e defina as permissões de cada uma (Chat, Leads, Clientes, Configurações).",
        "Acompanhe a saúde da integração com a Z-API (WhatsApp) nesta tela.",
      ],
      allowed: user.role === "admin",
    },
  ];
  const visibleCards = cards.filter((card) => card.allowed);

  return (
    <section className="page welcome-page">
      <header className="welcome-hero">
        <div className="welcome-hero-mark"><Sparkles size={26} /></div>
        <div><span className="eyebrow">Primeiros passos</span><h1>Bem-vindo(a) ao Sistema Karrer</h1><p>Um guia rápido de cada ferramenta liberada para o seu acesso. Clique em qualquer card para abrir o módulo correspondente.</p></div>
      </header>
      <div className="welcome-tip"><MessageSquare size={16} /><span>Dúvidas no dia a dia? Use o <strong>Chat interno da equipe</strong> (ícone "Equipe" na barra lateral) para pedir ajuda a qualquer colega, com menções e envio de prints.</span></div>
      <div className="welcome-grid">
        {visibleCards.map((card) => <button type="button" className="welcome-card" key={card.id} onClick={() => onNavigate(card.id)}>
          <div className="welcome-card-icon"><card.icon size={20} /></div>
          <div className="welcome-card-body">
            <h2>{card.title}</h2>
            <p>{card.summary}</p>
            <ul>{card.steps.map((step) => <li key={step}>{step}</li>)}</ul>
          </div>
        </button>)}
      </div>
    </section>
  );
}
