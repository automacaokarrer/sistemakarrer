# Direito em Alerta — páginas públicas

Duas páginas estáticas, fora do CRM, feitas a partir do Figma `Pgina-de-venda-casada`
(handoff no nó `28:7`). Nenhum arquivo daqui entra no build do Vite nem é servido pelo Worker.

| Pasta         | Página                        | Endereço previsto                 | Frames do Figma          |
| ------------- | ----------------------------- | --------------------------------- | ------------------------ |
| `consumidor/` | Landing de venda casada       | `consumidor.crmkarrer.com.br`     | `3:2`, `3:3`, `3:4`      |
| `links/`      | Página de links (bio)         | `links.crmkarrer.com.br`          | `15:8`, `15:9`, `15:10`  |
| `comum/`      | Tokens, fontes, logo, config  | copiado para dentro das duas      | identidade do `28:18`    |
| `originais/`  | PNGs exportados do Figma      | **não publicado**                 | —                        |

## Como montar e publicar

```bash
node scripts/paginas-build.mjs            # monta as duas em dist-paginas/
node scripts/paginas-build.mjs consumidor # monta só uma

npx wrangler pages deploy dist-paginas/consumidor --project-name karrer-consumidor
npx wrangler pages deploy dist-paginas/links      --project-name karrer-links
```

O build só copia `comum/` para dentro de cada página — é o que mantém as duas iguais na
identidade sem duplicar arquivo no repositório. `dist-paginas/` está no `.gitignore`.

## Onde ficam os destinos

Tudo em [`comum/config.js`](comum/config.js), nunca espalhado pelo HTML:

- `WHATSAPP_NUMERO` — número da instância principal do CRM (a do tráfego).
- `WHATSAPP_MENSAGENS` — a mensagem de cada botão **identifica a origem do lead**. O texto
  é o que permite reconhecer, no CRM, que a conversa veio da página.
- `LINK_TARIFAS_BANCARIAS`, `LINK_HIDROMETRO`, `LINK_APAGAO_ENERGIA` — vazios: enquanto
  essas páginas não existirem, o card abre o WhatsApp falando do assunto. **Não preencher
  com link inventado.**
- `INSTAGRAM_URL`, `FACEBOOK_URL` — vazios: o botão fica escondido até existir o perfil.
- `ENDPOINT_LEAD` — vazio: o formulário valida, monta a mensagem e leva ao WhatsApp, sem
  fingir que gravou lead. Com endpoint, passa a enviar ao servidor.
- `ENDPOINT_NOTICIAS` — vazio: o carrossel some em vez de mostrar notícia de exemplo.

## O que o servidor precisa oferecer (ainda não existe)

`ENDPOINT_LEAD` — `POST` com `multipart/form-data`, público, com limite por IP, honeypot
(`assunto`) e `idempotencyKey`. Campos: `origem=venda_casada`, `nome`, `whatsapp` (E.164),
`cidade`, `instituicao`, `tipo`, `consentimento`, `consentimentoTexto`, `consentimentoEm`,
`paginaUrl`, `arquivos[]` (PDF/JPG/PNG). **Resposta de sucesso: `{"ok": true}`** — a página
só confirma atendimento com essa forma; qualquer outra coisa vira erro na tela.

`ENDPOINT_NOTICIAS` — `GET` devolvendo `{"noticias": [...]}`, cada item com `id`, `titulo`,
`categoria`, `imagem`, `url`, `fonte`, `publicadaEm`. Ordenação e deduplicação já são feitas
na página; cache e sanitização são do servidor.

## Armadilhas já conhecidas

- **CSP:** `_headers` usa `script-src 'self'` e `style-src 'self'`. Nada de `<script>` inline,
  `style="..."` ou `onerror="..."` — já derrubou página do escritório antes. Pixel do Meta,
  Google Ads ou GA4 **não funcionam** sem antes liberar o domínio deles nesse arquivo.
- **Troca de domínio:** o endereço aparece só no `config.js` e no `connect-src` do `_headers`.
  Trocar de domínio depois é mexer nesses dois pontos, mais o DNS; o projeto Pages não muda.
- **Imagens:** os PNGs ficam em `originais/` e as versões servidas são WebP com `srcset`.
  Ao trocar arte no Figma, reexportar para `originais/` e gerar os WebP de novo.
- **Notícia de terceiro:** mostrar título, fonte, data e link para a origem. Imagem de
  terceiro que não carregar cai para a arte da marca — não copiar foto sem permissão.

## Verificação feita

Playwright em 1440, 1280, 768 e 390: sem overflow horizontal, sem erro de console ou de rede;
CTA rola até o formulário; validação barra envio incompleto e telefone sem DDD; FAQ abre e
fecha pelo teclado; todas as imagens com `alt` e todos os campos com rótulo.
