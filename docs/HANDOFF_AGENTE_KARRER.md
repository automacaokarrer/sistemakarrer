# Karrer Atendimento — visão geral para outro agente

Data do pacote: 29/10/2026
Domínio de produção: `https://crmkarrer.com.br`
Worker: `karrer-atendimento`
Banco: `karrer-atendimento-db`
Versão de produção validada: `4fa6728b-e270-4a66-85eb-af930015ad70`
Commit local consolidado: `4d85ea4`

## 1. O que é o sistema

O Karrer Atendimento é um CRM jurídico operacional. Ele centraliza atendimento via WhatsApp, leads, clientes, processos, intimações judiciais, agenda, tarefas, documentos, atividade da equipe e administração de usuários.

O fluxo de negócio principal é:

```text
Contato recebido → Atendimento humano → Lead classificado → Cliente cadastrado
→ Processo/partes/documentos → Intimação e prazo → Tarefa/Agenda → Providência registrada
```

## 2. Stack e execução

- Frontend: React + TypeScript + Vite.
- Backend: Cloudflare Worker em `src/worker/index.ts`.
- Banco: Cloudflare D1/SQLite.
- Arquivos: Cloudflare R2 para mídia do Chat e Google Drive institucional para documentos.
- Tempo real: WebSockets e Durable Object `ChatRoom`.
- Ícones: `lucide-react`.
- Testes unitários: Vitest.
- Testes de interface: Playwright.
- Deploy: Wrangler para o Worker e os assets da SPA.
- Rota de produção: domínio customizado `crmkarrer.com.br`.
- Cron: `0 11,16,21 * * *` UTC, correspondente a 07h, 12h e 17h no horário de Manaus.

Bindings de produção definidos no `wrangler.jsonc`:

- `DB` → D1 `karrer-atendimento-db`.
- `MEDIA` → R2 `karrer-atendimento-media`.
- `CHAT_ROOMS` → Durable Object `ChatRoom`.
- `ASSETS` → arquivos compilados do frontend.

## 3. Navegação e permissões

A SPA é montada em `src/client/App.tsx`. A barra lateral possui:

| Módulo | View | Acesso principal |
|---|---|---|
| Bem-vindo | `welcome` | Todos os usuários autenticados |
| Chat de atendimento | `chat` | Permissão Chat |
| Leads | `leads` | Permissão Leads |
| Ficha do lead | `lead` | Permissão Leads |
| Cadastro de clientes | `clients` | Permissão Clientes |
| Processos | `processes` | Clientes, Leads ou administrador |
| Google Drive | `drive` | Área administrativa/Drive configurado |
| Agenda | `calendar` | Chat ou Leads |
| Tarefas | `tasks` | Chat ou Leads |
| Intimações | `publications` | Permissão Intimações ou administrador |
| Jurídico | `legal` | Leads, Intimações ou administrador |
| Atividade da equipe | `activity` | Administrador |
| Configurações | `settings` | Administrador |

As permissões de usuário são administradas pela API e ficam no catálogo de permissões do próprio `App.tsx`. Configurações é protegida pelo papel de administrador mestre. Processos, Agenda, Tarefas e Drive herdam regras das áreas relacionadas e também são validados no Worker.

A view atual é persistida no parâmetro `view` da URL. O tema é salvo no `localStorage` pela chave `karrer.theme`.

## 4. Direção visual e design system

### Identidade

- Linguagem visual de operação jurídica: carvão, marrom quente, creme, dourado/âmbar e vermelho apenas para erro, exclusão ou urgência.
- Modo claro e escuro são suportados; o modo escuro recebe overrides em `src/client/theme.css` para impedir texto claro sobre superfície clara.
- Títulos e hero usam hierarquia editorial, com `eyebrow`, título principal, descrição e ações.
- Ícones são da biblioteca Lucide e representam ações ou módulos sem depender de emojis.
- Campos e botões usam bordas arredondadas, foco visível, estados de carregamento e mensagens de sucesso/erro.

### Arquivos de estilo

- `src/client/styles.css`: base visual e estilos globais.
- `src/client/polish.css`: refinamentos de páginas, cards, tabelas e responsividade.
- `src/client/theme.css`: tokens e compatibilidade claro/escuro.
- `src/client/modal-theme.css`: regras gerais para modais.
- `src/client/mobile.css`: ajustes de viewport móvel.
- CSS específico: `welcome.css`, `processes.css`, `publications.css`, `legal.css`, `team-chat.css` e `tags.css`.

### Padrões de layout

- Páginas usam hero, indicadores, toolbar, conteúdo principal e estados vazios.
- Modais devem manter cabeçalho e rodapé acessíveis, com rolagem somente no conteúdo quando necessário.
- O padrão compartilhado está em `src/client/ui/ModalShell.tsx`, `PageShell.tsx` e documentado em `docs/PADRAO_UI_MODAL_PAGINA.md`.
- A página de boas-vindas usa cards com categoria, duração, progresso, ilustração e tutorial passo a passo.
- A responsividade prioriza largura reduzida, ações empilhadas, tabelas adaptadas e ausência de overflow horizontal.

## 5. Inventário dos módulos da interface

### Bem-vindo

Arquivo: `src/client/WelcomePage.tsx`.

É o onboarding da aplicação. Possui hero, trilha Receba → Organize → Execute, cards de módulos e modais de tutorial. Os tutoriais foram auditados contra os fluxos reais e descrevem, entre outros pontos:

- Chat, filtros, status, anexos e histórico.
- Leads, período, atendente, classificação, horário e CSV.
- Clientes, CEP, documentos e limites de upload.
- Processos, origem do cliente, processo principal, recursos, rascunho e relatório.
- Intimações, prazos, ciência, providência e agenda.
- Agenda, tarefas, Drive, Atividade e Configurações.

Não há vídeos reais no repositório. O tutorial atual é visual e interativo; MP4/WebM devem ser adicionados somente a partir de gravações autorizadas das telas.

### Chat de atendimento

Implementado principalmente em `src/client/App.tsx`, com apoio de `src/client/api.ts`, `TeamChat.tsx` e `src/worker/realtime.ts`.

- Conversas de WhatsApp institucional.
- Filtros: Minhas, Não atribuídas, Não lidas e Quentes.
- Status da conversa: Nova, Em atendimento, Aguardando cliente e Finalizada.
- Classificação automática de lead: quente, morno ou frio, com possibilidade de alteração manual.
- Atribuição, leitura, presença, visto por último e eventos de entrada/assunção.
- Texto, imagem, áudio, vídeo, documento, pré-visualização e download autenticado.
- Edição de mensagem em até 15 minutos e exclusão para todos em até 2 dias, quando a mensagem atende às regras da integração.
- Colagem de prints com `Ctrl+V`.
- Chat interno da equipe via `TeamChat.tsx`, separado das conversas com clientes.

Tempo real:

- `/api/conversations/ws` para conversas.
- `/api/team-chat/ws` para equipe.
- WebSocket com heartbeat, reconexão e fallback periódico quando a conexão não está saudável.

### Leads

Componente em `src/client/App.tsx` (`LeadsPage`).

- Lista paginada de contatos/conversas.
- Filtros por período, atendente, classificação e horário de entrada.
- Métrica de primeira resposta por lead e por atendente.
- Gráfico de novos leads e distribuição quente/morno/frio.
- Alteração manual da classificação.
- Exportação CSV da lista filtrada.
- Abertura da ficha do lead e navegação para Chat/Clientes.

### Cadastro de clientes

Componente em `src/client/App.tsx` (`ClientsPage`).

- Cadastro e edição de nome, telefone, CPF, e-mail, endereço, banco/CCB e dados complementares.
- Busca de CEP via ViaCEP e preenchimento de endereço.
- Origem do cliente e indicação/referrer.
- Área do atendimento com detalhes específicos.
- Documentos vinculados ao cliente.
- Upload múltiplo: até 10 arquivos por envio, 10 MB por arquivo e 16 MB no total.
- Fallback para contatos que chegaram pelo WhatsApp sem cadastro completo.

### Processos

Componente dedicado em `src/client/ProcessesPage.tsx`, estilos em `src/client/processes.css` e backend em `src/worker/processes.ts`.

O módulo contém:

- Hero operacional, KPIs e busca por código, CNJ, parte, assunto ou comarca.
- Status: ativo, arquivado e encerrado.
- Natureza judicial/administrativa.
- Área jurídica, grupo/ tipo de ação, tipo de processo, assunto e localização.
- Cliente, CPF, polo ativo, polo passivo, outras partes e advogados monitorados.
- Fase, etapa, situação e datas de distribuição, protocolo e requerimento.
- Origem do cliente: Instagram, Facebook ou indicação de pessoa com nome.
- Hierarquia `legal_processes.origin_process_id`: um processo principal pode ter vários recursos derivados, como agravo de instrumento e agravo interno.
- Proteção contra auto-vínculo, ciclos e profundidade excessiva.
- Rascunho automático isolado por usuário em `process_drafts`, sem inserir processos incompletos no cadastro principal.
- Tarefa inicial opcional e vínculo com cliente/conversa/processo.
- Ficha com partes, intimações, tarefas, eventos, timeline e processos relacionados.
- Relatório PDF real em `/api/processes/report` com filtros, KPIs, fases, etapas, situações, responsáveis, tarefas e movimentações.

### Central de Intimações

Componente dedicado em `src/client/PublicationsPage.tsx`, backend em `src/worker/publications.ts`.

- Fonte oficial: DJEN/CNJ.
- Sincronização automática três vezes ao dia.
- Cards com assunto, CNJ, tribunal, advogado, status e prazos.
- Busca e filtros paginados.
- Abas de resumo, publicação original, tarefas, histórico e agenda/prazos.
- Registrar ciência.
- Direcionar prazo: confirmar o prazo legal, criar tarefa e enviar para a Agenda.
- Registrar providência com descrição, data e protocolo quando houver.
- Vincular processo com confirmação quando o CNJ divergir.
- Reprocessamento de prazos não identificados, restrito ao administrador.
- Proteções contra sincronizações concorrentes, duplicidade e tarefas repetidas.

### Agenda

Implementada em `src/client/App.tsx` (`CalendarPage`) e `src/worker/calendar.ts`.

- Grade mensal com navegação, Hoje e Atualizar.
- Filtro por usuário.
- Compromissos comuns, tarefas e prazos sugeridos de intimações.
- Criação com título, local/link, início, fim, cliente, conversa/lead, responsável e descrição.
- Sugestões de prazo por nível crítico, legal e ideal aguardam confirmação jurídica.
- Modal rico com processo, partes, tribunal, publicação, teor oficial e próxima ação.
- Criação de tarefa ligada à intimação.
- Abertura no Google Calendar, edição quando permitida e exclusão.
- Relatório de agenda por período, tipo e responsável.

### Tarefas

Implementadas em `src/client/App.tsx` (`TasksPage`) e `src/worker/tasks.ts`.

- Quadro com colunas A fazer, Em andamento, Concluída e Cancelada.
- Criação avulsa ou originada de processo, publicação, agenda, cliente ou conversa.
- Prioridade, prazo, responsável, descrição e link.
- Cards mostram atrasos, tarefas criminais, intimações e processos vinculados.
- Status é alterado pelos botões do card; o fluxo atual não deve ser documentado como drag-and-drop.
- Paginação por coluna e alertas globais para demandas vencidas ou próximas do vencimento.
- Idempotência por chave para evitar duplicidade em reenvios.

### Google Drive e Documentos

Implementados em `src/client/App.tsx` (`DrivePanel`, `DriveManagementPanel`, `DocumentsPanel`) e `src/worker/drive.ts`.

- Navegação de pastas, breadcrumb, busca no Drive inteiro, filtros e ordenação.
- Alternância entre lista e grade, com miniaturas protegidas por proxy.
- Upload de arquivos e pastas com subpastas.
- Nova pasta, mover, renomear, visualizar, baixar e excluir.
- Documentos do CRM podem ser vinculados a um cliente.
- OAuth de Drive usa estado protegido e tokens persistidos no D1 quando necessário.
- O catálogo local mantém metadados e vínculo com o cliente; o Google Drive é o armazenamento institucional.

### Jurídico

`src/client/LegalPage.tsx` reúne referências e encaminhamentos jurídicos, com navegação para Lead e Processo. O backend correspondente fica em `src/worker/legal-referrals.ts`.

### Atividade da equipe

Componente administrativo dentro de `src/client/App.tsx`.

- Filtros por usuário e período.
- KPIs de usuários, online, entradas e tempo de login.
- Resumo por usuário e por página.
- Detalhamento diário.
- Histórico de sessões, heartbeat, página atual e duração.

### Configurações

Componente administrativo em `src/client/App.tsx`, backend em `src/worker/settings.ts`.

- Usuários, papel, presença, e-mail, foto e acessos.
- Permissões Chat, Leads, Clientes, Intimações e Configurações.
- Perfil detalhado e edição protegida.
- Alteração de senha e redefinição por e-mail.
- Saúde da Z-API em modo de diagnóstico: requisições, aceites, falhas e timeouts.

## 6. Arquitetura do frontend

```text
src/client/main.tsx
        ↓
src/client/App.tsx  ── estado global, navegação, sidebar e páginas integradas
        ├── WelcomePage.tsx
        ├── ProcessesPage.tsx
        ├── PublicationsPage.tsx
        ├── LegalPage.tsx
        ├── TeamChat.tsx
        ├── theme.tsx / theme.css
        └── api.ts
```

`App.tsx` concentra muitos módulos legados. Antes de uma refatoração grande, preservar contratos de props, permissões e eventos de atualização. `ProcessesPage.tsx`, `PublicationsPage.tsx`, `WelcomePage.tsx` e `LegalPage.tsx` já estão separados por domínio.

O helper `src/client/api.ts` centraliza chamadas autenticadas, JSON, erros e upload. A interface atualiza dados locais após mutações e usa eventos WebSocket/storage quando necessário.

## 7. Arquitetura do Worker

```text
Request
  ↓
src/worker/index.ts  → autenticação, roteamento e tratamento de erro
  ├── auth.ts
  ├── repository.ts
  ├── processes.ts / process-report / process-drafts
  ├── publications.ts
  ├── calendar.ts
  ├── tasks.ts
  ├── drive.ts
  ├── zapi.ts / webhook.ts
  ├── realtime.ts / chat-room.ts
  ├── luna*.ts
  └── activity.ts / settings.ts
        ↓
 D1 · R2 · Durable Objects · Google APIs · Z-API · DJEN · OpenAI
```

O Worker valida sessão, permissões, payloads, idempotência e relações antes de persistir. As rotas protegidas não devem ser testadas em produção com dados reais sem autorização.

## 8. Grupos de API principais

- Autenticação: `/api/auth/*`.
- Chat: `/api/conversations`, `/api/conversations/*`, `/api/conversations/ws`.
- Chat interno: `/api/team-chat/*`, `/api/team-chat/ws`.
- Leads: `/api/leads/summary`, `/api/leads/attendants`, `/api/leads/:id/*`.
- Clientes: `/api/contacts`, `/api/contacts/:id`, `/api/contacts/:id/documents`.
- Processos: `/api/processes`, `/api/processes/options`, `/api/processes/report`, `/api/processes/draft`, `/api/processes/:id`.
- Intimações: `/api/publications`, `/api/publications/summary`, `/api/publications/sync`, `/api/publications/:id/*`.
- Agenda: `/api/calendar/events`, `/api/calendar/report`, `/api/webhooks/google-calendar`.
- Tarefas: `/api/tasks`, `/api/tasks/process-options`, `/api/processes/alerts`.
- Drive: `/api/drive/files`, `/api/drive/folders`, `/api/drive/ws`, `/api/drive/connect`, `/api/documents`.
- Administração: `/api/settings/users`, `/api/settings/activity`, `/api/settings/zapi-health`.
- Mídia: `/api/media` e rotas autenticadas de avatar/documentos.
- IA/Luna: `/api/ai/luna` e persistência em tabelas `luna_*`.

## 9. Modelo de dados por domínio

### Atendimento

`users`, `sessions`, `contacts`, `conversations`, `messages`, `notes`, `audit_logs`, `conversation_archives`, `conversation_assignment_events`, `conversation_entry_events`, `lead_tags`, `conversation_tags` e histórico de tags.

### Processos

`legal_processes`, `process_parties`, `process_lawyers`, `process_timeline`, `process_audit_logs`, `process_drafts`, `tasks.process_id`, `calendar_events.process_id` e vínculos com `judicial_publications`.

### Intimações

`monitored_lawyers`, `judicial_publications`, `publication_lawyers`, `publication_deadlines`, `publication_actions`, `publication_tasks`, `publication_calendar_events`, `publication_sync_logs`, `publication_audit_logs`, `publication_settings` e `publication_sync_locks`.

### Documentos e integrações

`contact_documents`, `google_oauth_states`, `google_oauth_tokens`, `google_drive_watch_channels`, `google_calendar_watch_channels`, `zapi_send_dedupe`, `zapi_event_locks`, `zapi_delivery_logs`.

### Operação e IA

`calendar_events`, `calendar_event_suggestions`, `tasks`, `user_login_sessions`, `user_page_visits`, `daily_whatsapp_report_deliveries`, `legal_referrals` e tabelas `luna_*`.

Migrations estão em `migrations/` e seguem numeração crescente. A versão publicada foi verificada com `No migrations to apply`.

## 10. Segurança e estabilidade

- Nunca versionar `.env`, `.dev.vars`, tokens, senhas, refresh tokens ou números institucionais.
- Usar somente contas institucionais da Karrer.
- Validar autorização no Worker, não apenas esconder botão no frontend.
- Manter idempotency keys em ações que podem ser reenviadas.
- Não aplicar seed de demonstração em produção.
- Não alterar ou apagar dados reais em validações sem autorização expressa.
- Processos isolados continuam válidos: `origin_process_id` é opcional e exclusão usa `ON DELETE SET NULL`.
- Rascunhos de Processo ficam separados de `legal_processes`.
- Prazos do DJEN são sugestões até confirmação jurídica; o sistema não deve inventar datas.
- O Google Drive usa rotas autenticadas/proxy e não deve expor links privados diretamente.

## 11. Testes e comandos

```powershell
npm install
npm run db:migrate:local
npm run dev
npm run typecheck
npm test
npm run build
npm run test:e2e
```

Validação realizada no estado publicado deste pacote:

- Typecheck aprovado.
- 45 arquivos e 226 testes unitários aprovados.
- Build de produção aprovado.
- E2E focado da página Bem-vindo aprovado em desktop e mobile.
- Produção respondeu HTTP 200 em `/`, `/api/health` e `/api/auth/status`.
- D1 remoto sem migrations pendentes.

O runner Playwright pode permanecer aberto no encerramento do servidor local; isso já ocorreu neste ambiente depois de emitir os resultados dos testes.

## 12. Estado operacional e pendências

- Produção está atualizada e funcionando.
- Não há vídeos tutoriais reais no repositório; a página usa ilustrações interativas.
- O código foi consolidado localmente no commit `4d85ea4`, mas o `push` para GitHub permanece pendente porque a credencial disponível não possui autenticação institucional válida para escrita.
- `debug.log` e `output/` são artefatos locais e não fazem parte do pacote de fonte.
- Qualquer novo agente deve ler `AGENTS.md`, `PROJECT_MEMORY.md` e este documento antes de alterar ou publicar.
