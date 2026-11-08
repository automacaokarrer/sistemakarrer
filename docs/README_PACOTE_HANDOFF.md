# Pacote de handoff — Sistema Karrer

Este ZIP foi preparado para outro agente entender rapidamente o sistema antes de alterar código.

## Ordem recomendada

1. `README_HANDOFF.md` — escopo e segurança do pacote.
2. `docs/HANDOFF_AGENTE_KARRER.md` — visão geral de interface, UI, arquitetura e operações.
3. `PROJECT_MEMORY.md` — histórico de decisões, produção e pendências.
4. `AGENTS.md` — regras obrigatórias do projeto.
5. `README.md` — instalação e comandos básicos.
6. `src/client/` — frontend React, páginas e estilos.
7. `src/worker/` — API e regras de negócio do Cloudflare Worker.
8. `migrations/` — evolução do banco D1.
9. `tests/` e arquivos `*.test.ts` — cobertura de regressão.

## Conteúdo excluído por segurança e tamanho

- `.env` e `.dev.vars`.
- `.git` e credenciais Git.
- `node_modules`, `dist` e `.wrangler`.
- `debug.log` e `output/`.
- Tokens, senhas, refresh tokens e qualquer segredo de produção.

O pacote é um snapshot técnico para leitura e trabalho. Antes de publicar qualquer modificação, o novo agente deve verificar o estado atual de produção e reler `PROJECT_MEMORY.md`.
