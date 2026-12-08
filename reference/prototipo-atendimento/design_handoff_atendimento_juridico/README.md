# Handoff: Sistema de Atendimento Jurídico (WhatsApp via Z-API)

## Overview
Sistema web para escritório de advocacia (ações consumeristas — venda casada de seguro prestamista em consignado). Recebe clientes do WhatsApp via **Z-API**, atende em um chat estilo WhatsApp Web, classifica leads (quente / morno / frio), gera relatórios e mantém cadastro de clientes. Três páginas principais + ficha do lead, com versão **PWA** (app web) para celular.

## About the Design Files
Os arquivos `.dc.html` deste pacote são **referências de design em HTML** (mockups), não código de produção. A tarefa é **recriar estas telas na stack do projeto** (recomendado: React/Next ou SvelteKit no front, Cloudflare Workers + D1 + R2 + Durable Objects/WebSocket no back). Todos os estilos estão inline nos arquivos — copie valores exatos de lá.

- `Sistema.dc.html` — **alta fidelidade** (fonte da verdade visual). Abra no navegador; pan/zoom no canvas. Telas identificadas por badges 2a–2e.
- `Wireframes.dc.html` — wireframes iniciais (referência de estrutura apenas).

## Fidelity
**High-fidelity.** Recriar pixel-perfect: cores, tipografia, espaçamentos e raios abaixo são finais.

## Design Tokens

### Cores
| Token | Hex | Uso |
|---|---|---|
| `ink-900` | `#1F1F1F` | sidebar, barra inferior mobile |
| `ink-800` | `#2B2B2B` | fundo da área de mensagens, botões primários, texto |
| `ink-700` | `#3A3A3A` | bolha recebida (do cliente) |
| `ink-600` | `#4A4A4A` / `#5A5A5A` | trilhos, placeholders de mídia |
| `taupe-500` | `#A59E8F` | acento, faixa lateral 6px, texto secundário sobre escuro |
| `sand-300` | `#D8D2C5` | bolha enviada (atendente), gradiente do header |
| `sand-200` | `#E6E2D8` | chips inativos |
| `sand-100` | `#F3F1EC` | fundo de páginas claras, lista de conversas |
| `line` | `#E2DED5` / `#F0EDE6` | bordas e divisores |
| `muted` | `#7A7264` / `#8A847A` | texto secundário / placeholder |
| `hot` | `#8C3B2E` | lead quente |
| `warm` | `#A59E8F` | lead morno (texto `#1F1F1F`) |
| `cold` | `#6F7C86` | lead frio |
| `online` | `#3E7C4A` (ponto) / `#2E5F38` (texto) | status online |
| `white` | `#FFFFFF` | cards |

Gradiente do header do chat / ficha: `linear-gradient(90deg,#A59E8F,#D8D2C5)`.

### Tipografia (Google Fonts)
- **Títulos**: `Cormorant Garamond` 600 — logo 26px, título de página 32px, título de painel 24px, nome do cliente no header 22px, KPI 40px.
- **Interface**: `IBM Plex Sans` 400/500/600 — corpo 14px, secundário 12–13px, rótulos de seção 11px uppercase `letter-spacing:1.2px`, meta 10–11px.
- `-webkit-font-smoothing:antialiased`.

### Espaçamento e forma
- Raios: cards 12–14px, inputs/botões 8px, chips 14px (pill), bolhas 12px com canto de 3px no lado do remetente, avatares círculo.
- Padding de página: 28px 32px. Gap entre cards: 14–18px.
- Sidebar: 232px (6px faixa taupe + 226px). Lista de conversas: 320px. Painel lateral da ficha: 360px.
- Sombra de card no canvas: `0 12px 40px rgba(0,0,0,.12)` (opcional em produção — use `0 1px 3px rgba(0,0,0,.06)`).
- Altura de inputs: 38px. Botões: 8–9px vertical / 14–18px horizontal.

## Screens / Views

### 2a — Chat de atendimento (desktop)
Grid `232px | 320px | 1fr`, altura 100vh.
- **Sidebar** (`#1F1F1F`): faixa 6px `#A59E8F` à esquerda; logo serif "Takeda & Advogados" (o `&` em taupe); label "ATENDIMENTO"; itens de menu 11px 14px padding, raio 8, ícone 18px + label. Ativo: fundo `#F3F1EC`, texto `#2B2B2B`, peso 500; inativo: texto `#D8D2C5`, hover `#2B2B2B`. Badge de não lidas no item Chat. Rodapé: avatar 34px iniciais + nome + "Disponível".
- **Lista de conversas** (`#F3F1EC`, borda direita `#E2DED5`): título serif 24px + "12 não lidas"; busca (branco, borda `#E2DED5`, 9px 12px); chips Todas / Não lidas / Quentes. Item: grid `44px 1fr auto`, padding 14px 18px, avatar 44px com iniciais, ponto online 11px `#3E7C4A` com borda branca 2px, nome 500, prévia 12px `#7A7264` com ícone do tipo de mídia, hora 11px, badge de não lidas 18px `#2B2B2B`. Item ativo: fundo branco + `border-left:3px solid #2B2B2B`.
- **Header da conversa**: gradiente taupe→areia, padding 16px 28px; avatar 52px; nome serif 22px; linha de status 12px: `Online` (verde) · `Visto por último hoje às 14:31` · pill de classificação; botões "Ver ficha do lead" (primário) e menu ⋮ (outline 36px).
- **Mensagens** (`#2B2B2B`, padding 18px 32px, gap 10px, fonte 14px/1.45): indicador topo "Carregando mensagens..." 12px taupe com ícone giratório; separador de data pill `#353535`; bolha recebida `#3A3A3A` texto `#F3F1EC`, raio `12 12 12 3`, max-width 58%; bolha enviada `#D8D2C5` texto `#2B2B2B`, raio `12 12 3 12`; hora 10px alinhada à direita (enviada: "14:05 · Lido"). Imagem: card 240px com thumbnail raio 8. Áudio: botão play 34px taupe, barra de progresso 3px `#5A5A5A` com progresso `#D8D2C5` e knob 11px, duração 11px. Documento: ícone 40px quadrado `#2B2B2B`, nome 500, "2 páginas · 340 KB". "Maria está digitando…" 12px itálico taupe.
- **Composer** (`#F3F1EC`, borda superior, padding 14px 28px): botões anexo e imagem 38px (hover `#E6E2D8`), campo branco raio 10 padding 11px 16px, botão microfone 42px `#2B2B2B` (vira **enviar** quando há texto).

### 2b — Leads
Sidebar igual; conteúdo em `#F3F1EC`, padding 28px 32px, rows `auto auto auto 1fr`, gap 18.
- Cabeçalho: "Leads" serif 32px + "Atualizado agora · 184 contatos"; filtros à direita (período, atendente — selects brancos com chevron) e botão primário "Exportar relatório" (ícone download) → PDF/Excel.
- 4 KPIs (grid 4 col, gap 14, raio 12, padding 18 20): Total (fundo `#2B2B2B`, label taupe), Quentes / Mornos / Frios (brancos, `border-top:3px` na cor da classe), número serif 40px, subtexto 12px.
- Gráficos (2fr 1fr, altura 190): barras "Novos leads por dia" (barras `#D8D2C5`, destaque `#A59E8F`, máximo `#2B2B2B`, raio 3 no topo); donut `conic-gradient(#8C3B2E 0 22%, #A59E8F 22% 58%, #6F7C86 58%)` 112px com centro branco 74px mostrando total; legenda + "Tempo médio de 1ª resposta 4 min".
- Tabela (card branco raio 12): toolbar de chips + busca 220px; colunas `2.2fr 1.3fr 1fr 1.6fr 1.1fr 1fr` — Nome (avatar 30px + nome 500), Telefone, Classificação (pill 11px), Etapa, Último contato, ação "Abrir chat →". Linhas padding 12px 18px, divisor `#F0EDE6`.

### 2c — Ficha do lead
- Header card gradiente raio 14: voltar "‹ Leads", avatar 60px, nome serif 28px, linha meta (telefone · Online · visto por último · Origem: WhatsApp), botões "Abrir chat" (primário) e "Editar cadastro" (outline).
- Coluna esquerda (card branco): abas **Histórico da conversa** / Mídias e documentos / Anotações / Linha do tempo (ativa: `border-bottom:2px solid #2B2B2B`); indicador "Carregando mensagens..."; histórico em grid `84px 1fr` (timestamp 12px muted, `Remetente — texto`), mídias como chips `#F3F1EC`; áudios mostram transcrição opcional; rodapé "Histórico somente leitura · para responder, abra o chat."
- Coluna direita 360px: card escuro **Classificação** (segmented Quente `#8C3B2E` / Morno / Frio, "Pontuação 82 / 100", barra 6px, critérios com pontos verdes/cinza); card **Dados do cliente** (CPF mascarado, Banco · CCB, Etapa, Responsável, 1º contato); card **Anotações internas** (textarea `#F3F1EC`).

### 2d — Cadastro de clientes
- Título serif 32 + subtítulo "O número de WhatsApp vincula o cadastro às conversas recebidas"; busca 240px; botão "Novo cliente".
- Form (card branco, padding 22 26): avatar placeholder 56px; seções uppercase 11px: **Dados pessoais** (Nome*, WhatsApp*, CPF*, RG · Órgão emissor, Nascimento, E-mail — 2 col), **Endereço** (Logradouro, Cidade/UF, CEP — `2fr 1fr 1fr`), **Atendimento** (Banco/Financeira select, Classificação inicial segmented, Responsável select — 3 col); **Documentos** dropzone `border:1px dashed #A59E8F`, fundo `#FAF9F6`, 64px; rodapé Cancelar (outline) / Salvar cliente (primário). Inputs 38px, borda `#D8D2C5`, foco `#2B2B2B`, rótulo 12px 500 acima.
- Painel direito 320px: **Recentes** (lista com iniciais, banco, ponto colorido da classificação) e aviso "3 contatos pendentes de cadastro · Completar cadastro".

### 2e — App web (PWA), 320px
Barra inferior `#1F1F1F` com 3 abas (Chat / Leads / Cadastro), ícone 20px + label 10px; ativa em `#F3F1EC`, inativa `#8A847A`. Safe-area inferior 22px.
- **Conversas**: header escuro com título serif 26 + busca; lista igual ao desktop (avatar 42).
- **Chat**: header gradiente com voltar, avatar 40, nome 15px 500, status, pill de classe; mensagens idênticas ao desktop com max-width 82%; composer com anexo, campo e microfone 38px.
- **Leads**: header escuro com 3 mini-KPIs (border-top 2px na cor da classe); chips de filtro; cards brancos raio 10 (avatar 34, nome, etapa, pill); mini gráfico 7 dias.

## Interactions & Behavior

### Carregamento de mensagens (igual WhatsApp Web)
- Ao abrir uma conversa: `GET /conversations/:id/messages?limit=40` → 40 mais recentes do **Cloudflare D1**; scroll posicionado no fim.
- Ao rolar até o topo (threshold ~200px): mostrar "Carregando mensagens..." e chamar `?limit=40&before=<cursor>`; **paginação por cursor** (`created_at,id` da mensagem mais antiga carregada); manter a posição de scroll após inserir (ajustar `scrollTop` pela diferença de `scrollHeight`).
- Nunca carregar o histórico inteiro. Sem mais páginas → ocultar indicador.
- **Tempo real via WebSocket** (Durable Object por conversa ou canal global): `message.new`, `message.status` (enviado/entregue/lido), `presence` (online / visto por último), `typing`. Novas mensagens entram no fim; se o usuário não está no fim, mostrar botão "↓ novas mensagens".
- **Z-API** apenas para enviar/receber (webhook → Worker → grava no D1 → publica no WS). Histórico **sempre** do D1.
- Mídias (imagem, áudio, vídeo, documento) → **Cloudflare R2**; a mensagem guarda `media_key`, `mime`, `size`, `duration`, `thumbnail_key`. Servir via URL assinada.
- Envio: anexo (documento) e imagem pelos botões do composer; áudio — segurar o microfone para gravar (MediaRecorder → R2 → Z-API), soltar para enviar, arrastar/cancelar. Enter envia, Shift+Enter quebra linha.
- Estados: bolha enviada com hora + `Enviando…` / `Enviado` / `Lido`; falha mostra "Não enviado · tentar novamente".

### Presença
Header mostra `Online` (ponto verde) quando Z-API reporta presença; caso contrário `Visto por último <data/hora>` formatado (hoje às 14:31 / ontem às 09:10 / 03/09 às 18:00).

### Leads
- Classificação manual (segmented) sobrescreve a automática. Pontuação automática (0–100) a partir de: tempo de resposta, documentação enviada, nº de interações em 48h, etapa do funil, dias sem resposta. Quente ≥ 70, Morno 40–69, Frio < 40 (ajustável).
- Filtros por classificação, período e atendente; busca por nome/telefone; ordenação por último contato.
- Exportar relatório: PDF e XLSX do conjunto filtrado (KPIs + tabela).
- "Abrir chat →" navega para `/chat/:conversationId`.

### Cadastro
- WhatsApp obrigatório e único (E.164). Ao salvar, vincular a conversa existente pelo número. CPF validado (dígitos verificadores). Contatos que chegam sem cadastro aparecem como "pendente de cadastro".
- Upload de documentos → R2, associados ao cliente.

### Responsividade
- ≥ 1280: 3 colunas. 1024–1279: sidebar vira rail de ícones 64px. < 768 (PWA): uma tela por vez com barra inferior; lista → chat com botão voltar.
- PWA: `manifest.json` (theme `#1F1F1F`, background `#F3F1EC`), service worker cacheando shell; notificações push para novas mensagens (opcional).

## State Management
- `conversations[]` (id, contato, última mensagem, não lidas, presença, classificação).
- `messages[conversationId]` = `{ items[], oldestCursor, hasMore, loadingOlder }`.
- `presence[contactId]` = `{ online, lastSeenAt }`.
- `leads` (filtros, página, KPIs agregados) e `leadDetail` (ficha + histórico + notas).
- `currentUser` (atendente), `wsStatus` (conectado / reconectando).

### Modelo de dados sugerido (D1)
- `contacts(id, phone UNIQUE, name, cpf, rg, birth_date, email, address_*, bank, ccb, created_at)`
- `conversations(id, contact_id, assignee_id, stage, classification, score, last_message_at, unread_count)`
- `messages(id, conversation_id, direction, type[text|image|audio|video|document], body, media_key, mime, size, duration, status, zapi_message_id, created_at)` — índice `(conversation_id, created_at DESC, id DESC)` para cursor.
- `notes(id, conversation_id, author_id, body, created_at)`
- `users(id, name, role)`

## Assets
- Fontes: Google Fonts — Cormorant Garamond (500, 600), IBM Plex Sans (400, 500, 600).
- Ícones: inline SVG 24×24, stroke 1.8, sem preenchimento (chat, leads, plus, busca, clipe, imagem, microfone, play, documento, atualizar, chevron). Equivalentes no Lucide.
- Nome "Takeda & Advogados" é placeholder — substituir pela marca do escritório.

## Files
- `Sistema.dc.html` — mockups de alta fidelidade (2a chat, 2b leads, 2c ficha do lead, 2d cadastro, 2e PWA).
- `Wireframes.dc.html` — wireframes iniciais.
- `support.js` — runtime necessário para abrir os `.dc.html` localmente (não faz parte do produto).
