# API Hub — Guia operacional de instâncias Z-API

Última revisão: 8 de novembro de 2026 · versão do Worker em produção quando este documento foi escrito: `92e15458-913e-4647-8f2c-0440e957005d`.

Este guia é para a administração do CRM Karrer. Ele responde quatro perguntas:

1. O que é o API Hub e como ele organiza as integrações?
2. Como cadastrar uma nova instância Z-API?
3. Como configurar os webhooks na Z-API e no CRM?
4. O que fazer quando aparece erro (ex.: `Instance not found`, "QR Code indisponível", "mensagem nova não chega")?

Nada aqui exige mexer no código. Tudo é feito pelo navegador, com um administrador logado no CRM.

---

## 1. Conceitos

### Instância Z-API

Cada **instância** Z-API corresponde a **um aparelho/número de WhatsApp** conectado. O CRM Karrer suporta várias instâncias simultâneas. Hoje existem duas configurações possíveis para uma instância:

- **Instância principal (legada / Tráfego)** — usa secrets globais do Worker (`ZAPI_INSTANCE_ID`, `ZAPI_INSTANCE_TOKEN`, `ZAPI_WEBHOOK_TOKEN`) e o endpoint fixo de webhook `/api/webhooks/zapi/<token>`. Existe uma e somente uma instância legada por ambiente.
- **Instâncias gerenciadas** — cadastradas pela tela "API Hub → Diagnóstico → Nova instância". Cada uma vive em `api_hub_zapi_instances` com Instance ID em texto e Instance Token cifrado (AES-GCM via `API_HUB_ENCRYPTION_KEY`). Cada instância gerenciada ganha uma URL de webhook própria com chave individual.

### Client Token

Secret `ZAPI_CLIENT_TOKEN`. É único por **conta** Z-API (não por instância) e é compartilhado entre todas as instâncias da mesma conta. Fica na aba `Secrets` do API Hub em `Z-API · Conta`.

### Canal da conversa

Cada conversa de WhatsApp fica vinculada a um canal (`conversation_channels.instance_ref`). O mesmo contato pode ter uma conversa em cada instância. A UI do Chat mostra o nome do canal (badge "Tráfego", "Karrer", etc.) em cada conversa e permite transferir entre canais pelo seletor "Canal" no painel da conversa.

---

## 2. Cadastrar uma nova instância

Pré-requisitos no painel Z-API (`https://app.z-api.io`):

- A instância já existe na conta Z-API.
- Você tem em mãos o **Instance ID** e o **Instance Token** dessa instância.
- Você tem em mãos o **Client Token** da conta (está no topo do painel, campo de cadeado).

### Passos no CRM

1. Entre como administrador em `https://crmkarrer.com.br`.
2. Vá em **API Hub → Diagnóstico**.
3. Clique em **+ Nova instância** (canto superior direito).
4. Preencha:
   - **Nome de identificação** — nome curto que identifica o aparelho (ex.: "Karrer", "WhatsApp Comercial"). Esse nome vira o badge no Chat.
   - **ID da instância** — Instance ID copiado do painel Z-API.
   - **Token da instância** — Instance Token copiado do painel Z-API.
5. Clique **Cadastrar**. O token é cifrado antes de ser salvo.
6. A instância aparece como card em "Instâncias conectadas" com status "Não verificada".
7. Clique **Verificar**. O status deve virar "Desconectado" (ainda falta conectar o QR).

Se o status vier como "Com erro" / "Instance not found", veja a seção **4. Troubleshooting**.

### Configurar o webhook na Z-API

1. No CRM → **API Hub → aba Webhooks**.
2. Localize a linha da sua instância nova. Deve haver botão **Copiar URL**.
3. Copie a URL. Formato:

   ```
   https://crmkarrer.com.br/api/webhooks/zapi-hub/<id-da-instancia>/<chave-longa>
   ```

   A autenticação é feita pela chave longa dentro da própria URL — não precisa configurar token separado na Z-API.

4. No painel Z-API, abra a instância e vá em **Webhooks e configurações gerais**.
5. Cole **a mesma URL** nos seis campos:
   - Ao enviar
   - Ao desconectar
   - Ao receber
   - Presença do chat
   - Receber status da mensagem
   - Ao conectar
6. Deixe todos os toggles **"Ignorar webhook de..."** desligados (cinza).
7. Ative **"Notificar as enviadas por mim também"** se quiser que mensagens enviadas pelo celular (não pelo CRM) apareçam no chat. Recomendado: ligado.
8. Em "Configurações ao receber", deixe todos os toggles de "Ignorar..." desligados, a menos que queira filtrar grupos (nesse caso ligue só "Ignorar mensagens de grupos").
9. Salve na Z-API.

### Conectar o celular

1. No CRM → API Hub → Diagnóstico → cartão da instância → botão **Reconectar**.
2. O modal mostra o QR Code. Ele renova automaticamente até três vezes; depois use **Atualizar QR**.
3. No celular que será vinculado: WhatsApp → três pontinhos → **Dispositivos conectados** → **Conectar um dispositivo** → escaneie o QR.
4. O CRM detecta a conexão em poucos segundos e fecha o modal sozinho. O status do card vira "Conectado".
5. Envie uma mensagem de teste para o número conectado. Deve aparecer no Chat do CRM em segundos, com badge correspondente ao nome da instância.

---

## 3. Editar credenciais de uma instância cadastrada

Caso o Instance Token precise ser trocado (token regenerado na Z-API, instância migrada, erro no cadastro inicial), **não cadastre uma nova** — edite a existente:

1. API Hub → Diagnóstico → cartão da instância → botão **Editar**.
   (Também existe na aba **Secrets → Z-API · Outras instâncias gerenciadas → Editar credenciais**.)
2. Modal abre com os campos preenchidos. Deixe em branco o que não deve mudar.
3. Para trocar só o token, cole o novo em "Novo token da instância" e salve.
4. Clique **Verificar** no card para confirmar. Se o novo token for válido, o status sai do "Com erro".

> O token antigo é sobrescrito imediatamente. Não existe desfazer. Confirme o valor no painel Z-API antes de salvar.

---

## 4. Troubleshooting

### `Instance not found`

A Z-API responde com esse erro quando o par `Instance ID + Instance Token` não é reconhecido. Verifique, em ordem:

1. O **Instance ID** cadastrado no CRM bate caractere por caractere com o do painel Z-API? Abra `API Hub → Secrets → Z-API · Outras instâncias gerenciadas` — o ID é mostrado no card. Compare com `app.z-api.io → Instâncias → ID da instância`.
2. Se o ID bate, o **Instance Token** provavelmente está errado. Copie o Token da instância no painel Z-API (campo "Token", não "Client Token") e edite a instância no CRM colando o novo token.
3. Se o token foi regenerado na Z-API, qualquer webhook previamente configurado continua válido — a URL é do CRM, não da Z-API. Só precisa atualizar o token no CRM.

### "QR Code indisponível" / "Este QR Code expirou"

Esperado após ~20 segundos de inatividade. Clique **Atualizar QR**. Se der o mesmo erro imediatamente, a instância está em um estado que a Z-API não permite gerar QR — normalmente é o próprio `Instance not found` (credencial inválida). Siga o troubleshooting anterior primeiro.

### Mensagem nova não chega no Chat

Diagnóstico:

1. **A instância está conectada?** API Hub → Diagnóstico → card da instância → deve estar "Conectado" com telefone preenchido. Se não está, conecte pelo QR primeiro.
2. **O webhook está configurado na Z-API?** Entre em `app.z-api.io → sua instância → Webhooks e configurações gerais`. Os seis campos devem ter a URL que você copiou do API Hub → Webhooks.
3. **Os toggles "Ignorar webhook de..." estão desligados?** Se "Ignorar webhook de recebimento" estiver ligado, mensagens recebidas não chegam ao CRM.
4. **O API Hub registra os eventos?** API Hub → Monitor → procure por eventos da sua instância. Se eventos de `message.new` aparecem lá e nada chega ao Chat, há bug de lado do CRM — reporte.
5. Se nenhum evento aparece no Monitor, a Z-API não está postando para o endereço certo — reconfigure os webhooks na Z-API.

### "Sessão expirada" durante OAuth do Google Drive

Problema separado, documentado em `PROJECT_MEMORY.md`. Resumo: usar `SameSite=Lax` no cookie de sessão; se o botão de reconexão for clicado após sessão expirar, entrar novamente no CRM e repetir a reconexão.

### Site fora do ar / TCP timeout

Se `crmkarrer.com.br` não responde:

1. Confirme com teste externo (ex.: `https://check-host.net/check-http?host=https://crmkarrer.com.br`). Se outros países respondem 200, o problema é local da sua rede.
2. Rode `ipconfig /flushdns` no Windows, reinicie o modem, ou troque de rede (celular 4G).
3. Se o teste externo também retorna timeout, abra o painel Cloudflare → Workers & Pages → `karrer-atendimento` → Domains. Deve existir `crmkarrer.com.br` como custom domain, status ativo. Nunca crie uma rota `crmkarrer.com.br/*` em paralelo — ela conflita com o custom domain.

### Rollback de uma publicação

```
npx wrangler rollback <version-id> --name karrer-atendimento
```

Versões conhecidas como estáveis históricas:

- `f7ed8555-be5e-4315-ab27-ca815716a5eb` — antes da arquitetura de múltiplas instâncias Z-API.
- `ccc20506-6de7-4255-9683-c187a8671983` — primeira versão com múltiplas instâncias, sem editor de credenciais.
- `3e5b0cd1-2b4f-40bb-818c-b52fb6f17081` — adiciona editor de credenciais (botão "Editar").
- `2d900954-aad1-4f8a-9116-df5860932642` — enriquece cards da aba Secrets.
- `92e15458-913e-4647-8f2c-0440e957005d` — adiciona a seção "Outras instâncias gerenciadas" na aba Secrets.

Rollback do Worker reverte apenas o código. As tabelas `conversation_channels`, `api_hub_zapi_instances` e as colunas adicionais em `messages` permanecem, inertes. Não há migration destrutiva em nenhuma versão listada.

---

## 5. Referência rápida de localização no CRM

| O que você quer fazer | Onde ir |
|---|---|
| Ver todas as instâncias e status | API Hub → Diagnóstico |
| Cadastrar uma nova instância | API Hub → Diagnóstico → + Nova instância |
| Corrigir o token de uma instância | API Hub → Diagnóstico → card → Editar · ou · Secrets → Outras instâncias gerenciadas → Editar credenciais |
| Copiar URL de webhook para a Z-API | API Hub → Webhooks |
| Ver os secrets globais (Client Token, Google, OpenAI, etc.) | API Hub → Secrets |
| Ver eventos recentes (debug) | API Hub → Monitor |
| Transferir uma conversa entre canais | Chat → conversa aberta → seletor "Canal" no painel |

---

## 6. Campos dos secrets Z-API

| Secret | Pertence a | Onde encontrar na Z-API |
|---|---|---|
| `ZAPI_INSTANCE_ID` | Instância Tráfego (legada) | Painel Z-API → Instâncias → sua instância Tráfego → Instance ID |
| `ZAPI_INSTANCE_TOKEN` | Instância Tráfego (legada) | Painel Z-API → Instâncias → sua instância Tráfego → Token (NÃO o Client Token) |
| `ZAPI_CLIENT_TOKEN` | Conta Z-API inteira | Painel Z-API → topo da página → ícone de cadeado / Client Token |
| `ZAPI_WEBHOOK_TOKEN` | Instância Tráfego (legada) | Definido por você; use o mesmo em Z-API → Webhooks → campo de verificação |

Instâncias gerenciadas (ex.: Karrer) **não aparecem como secrets globais**. Cada uma tem Instance ID e Token armazenados na tabela `api_hub_zapi_instances` (token cifrado por AES-GCM com `API_HUB_ENCRYPTION_KEY`).

---

## 7. Segurança operacional

- Nunca compartilhe o conteúdo dos campos de token em chat, e-mail, Slack ou documentos. Se compartilhar por engano, regenere o token no painel Z-API e atualize no CRM.
- A chave `API_HUB_ENCRYPTION_KEY` fica somente como binding do Worker (não aparece na aba Secrets como editável). Não rotacione sem planejamento — rotacionar invalida todos os tokens cifrados no banco, que precisarão ser regravados manualmente.
- Capturas de tela do painel Z-API frequentemente mostram parte do token na URL. Antes de compartilhar prints com qualquer agente (humano ou IA), oculte URLs e campos sensíveis.
