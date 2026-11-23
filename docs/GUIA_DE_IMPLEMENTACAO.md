# Guia de implementação — Karrer Atendimento

Regras para que qualquer nova funcionalidade se encaixe no sistema sem remendos. Atualizado em 17/11/2026 após a auditoria geral.

## Antes de mexer
1. Ler `PROJECT_MEMORY.md` (entrada mais recente) e este guia.
2. Explicar mudança, impacto, validação e rollback e **esperar aprovação** antes de alterar, testar contra produção, publicar ou mexer em dados (AGENTS.md).
3. Nunca registrar valores de segredos em código, docs, commits ou saídas. Cadastro de segredo só pela UI do API Hub.

## Verificação obrigatória (antes de pedir deploy)
- `npm run check` (typecheck + vitest). Todos devem passar.
- `npx playwright test` quando mexer em tela (desktop e mobile). Testes de e2e usam a UI real: se mudar texto/estrutura, atualize o teste junto.
- Mudança visual: abrir o navegador real, medir e ver **claro e escuro**, menus/modais abertos, antes e depois (ver memória `feedback_design_check_in_browser_first`).
- Deploy sempre por `npm run deploy` (faz build). Nunca `wrangler deploy` sozinho.

## Mensagens e WhatsApp
- Toda mensagem entra por `normalizeIncoming` → `classifyIncomingContent` (`src/worker/zapi-incoming.ts`). Tipo novo = novo ramo ali, com teste em `zapi.test.ts`/`webhook-recipient.test.ts`.
- `messages.type` tem CHECK (`text|image|audio|video|document`). Conteúdo especial usa `kind` + `payload_json` (aditivos) e `body` legível. Nunca reconstruir a tabela.
- Marcas de estado vão em `payload_json` (`origin:"phone"`, `revokedAt`), nunca em `deleted_at` (reservado ao apagar feito pelo CRM). **O CRM não perde mensagem apagada no celular.**
- Webhook é idempotente por `(zapi_message_id, zapi_instance_ref)`; contato casa por telefone **com/sem 9º dígito** (`phoneVariants`) e por LID. Não criar contato novo sem consultar variantes.
- Cada contato pode ter um canal por instância (`conversation_channels`). Conversa só aparece no chat se tiver mensagem; cadastro/lead não vira conversa (usar "Iniciar conversa").
- `@lid` não é telefone: não enviar mídia/ações de edição/exclusão e não buscar foto.
- Presença: `conversation.presence` pelo WebSocket; `online` expira em 5 min (`effectiveOnline`).

## Banco de dados
- Migrations **aditivas** e numeradas; aplicar em produção só com aprovação. Todo teste que monta tabelas à mão precisa das colunas novas (`kind`, `payload_json`, `channel_id`…): atualize os harnesses junto.
- Tabela nova de rastreamento nasce com migration de backfill dos dados existentes.

## Front-end
- Estilos de tema: cada cor clara precisa do par `:root[data-theme="dark"]`. Blocos novos vão no fim de `theme.css`; use variáveis `--theme-*` quando existirem.
- Cabeçalho do chat segue o modelo aprovado (hero v3): alturas 48px/64px, grid de 4 cartões. Não reintroduzir alturas diferentes.
- Barra mobile: `--mobile-bar-h`; novos itens de menu rolam horizontalmente, não empilham.
- Validar o shape da resposta da API antes de usar (mock devolve `{ok:true}` em rota desconhecida).
- Capturar `event.currentTarget` antes de qualquer `await`.

## Permissões
- Permissão nova = migration + tipos + persistência + renderização; gates do router só em PR próprio.
