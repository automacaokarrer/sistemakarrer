/** Guia de cada secret: formato, onde conseguir, como conferir depois da troca e o que acontece se estiver errado. Só texto, sem valores. */
export interface ApiHubSecretGuide {
  link: { label: string; url: string } | null;
  format: string;
  steps: string[];
  verify: string;
  risk: string;
}

const ZAPI = { label: "Abrir o painel da Z-API", url: "https://app.z-api.io" };
const GOOGLE_CONSOLE = { label: "Abrir o Google Cloud Console", url: "https://console.cloud.google.com" };

const GUIDES: Record<string, ApiHubSecretGuide> = {
  ZAPI_INSTANCE_ID: {
    link: ZAPI, format: "Texto alfanumérico longo (ex.: 3D5C8A8B91F0…). Sem espaços.",
    steps: ["Entre no painel da Z-API com a conta do escritório.", "Abra o menu Instâncias e clique na instância do número Tráfego.", "Copie o campo “ID da instância”."],
    verify: "Abra a aba Diagnóstico e clique em Verificar no cartão da instância principal: deve aparecer “Conectado”.",
    risk: "Com o ID errado o número Tráfego deixa de enviar e de receber mensagens.",
  },
  ZAPI_INSTANCE_TOKEN: {
    link: ZAPI, format: "Texto alfanumérico longo. Fica na mesma tela do ID da instância.",
    steps: ["Entre no painel da Z-API e abra Instâncias.", "Clique na instância do número Tráfego.", "Copie o campo “Token da instância”. Se gerar um token novo na Z-API, o antigo deixa de valer e precisa ser trocado aqui."],
    verify: "Na aba Diagnóstico, clique em Verificar na instância principal.",
    risk: "Com o token errado a Z-API recusa as chamadas e o número Tráfego fica sem enviar mensagens.",
  },
  ZAPI_CLIENT_TOKEN: {
    link: ZAPI, format: "Texto alfanumérico. É o token da conta, diferente do token de cada instância.",
    steps: ["Entre no painel da Z-API.", "Abra Segurança (ou Configurações da conta) e procure “Token de segurança da conta” (Client-Token).", "Copie o valor. Ele vale para todas as instâncias da conta."],
    verify: "Na aba Diagnóstico, clique em Verificar em qualquer instância.",
    risk: "Sem o Client-Token correto todas as instâncias da conta deixam de funcionar no CRM.",
  },
  ZAPI_WEBHOOK_TOKEN: {
    link: ZAPI, format: "Senha longa e aleatória definida por você (mínimo 24 caracteres).",
    steps: ["Gere uma senha longa e aleatória (um gerenciador de senhas ajuda).", "Salve o valor aqui.", "No painel da Z-API, abra Webhooks da instância Tráfego e use o mesmo valor no campo de verificação."],
    verify: "Envie uma mensagem de teste para o número Tráfego e confira em Monitor → Atividade recente se o evento chegou.",
    risk: "Se os dois lados forem diferentes, o sistema rejeita os eventos da Z-API e as mensagens recebidas não aparecem no chat.",
  },
  RESEND_API_KEY: {
    link: { label: "Abrir o Resend", url: "https://resend.com/api-keys" }, format: "Começa com re_ seguido de letras e números.",
    steps: ["Entre em resend.com com a conta do escritório.", "Abra API Keys e clique em Create API Key.", "Escolha permissão de envio, copie a chave (ela só aparece uma vez) e cole aqui."],
    verify: "Convide um usuário de teste ou use “Esqueci a senha” e confira se o e-mail chega.",
    risk: "Sem a chave o sistema não envia convites, redefinição de senha nem e-mails automáticos.",
  },
  EMAIL_FROM: {
    link: { label: "Abrir domínios do Resend", url: "https://resend.com/domains" }, format: "Nome <endereco@dominio>. Ex.: Karrer Atendimento <acesso@crmkarrer.com.br>",
    steps: ["Abra Domains no Resend e confirme que o domínio está verificado.", "Escolha o endereço remetente nesse domínio.", "Cole aqui no formato Nome <endereco@dominio>."],
    verify: "Dispare um e-mail de teste (redefinição de senha) e veja o remetente.",
    risk: "Domínio não verificado faz o Resend recusar o envio.",
  },
  GITHUB_TOKEN: {
    link: { label: "Criar token no GitHub", url: "https://github.com/settings/personal-access-tokens/new" },
    format: "Começa com github_pat_ (fine-grained). Sem espaços.",
    steps: ["Entre no GitHub com a conta dona do repositório do sistema.", "Abra Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token.", "Em Repository access escolha Only select repositories e marque o repositório do sistema.", "Em Permissions → Repository permissions marque Contents: Read and write (Metadata fica em Read-only).", "Defina a validade, gere, copie o token (ele só aparece uma vez) e cole aqui."],
    verify: "Depois de salvar, clique em Testar acesso no cartão: deve aparecer o repositório com permissão de escrita.",
    risk: "Token vencido ou sem permissão de escrita no repositório não serve para enviar o código.",
  },
  OPENAI_API_KEY: {
    link: { label: "Abrir as chaves da OpenAI", url: "https://platform.openai.com/api-keys" }, format: "Começa com sk- seguido de letras e números.",
    steps: ["Entre em platform.openai.com com a conta do escritório.", "Abra API keys e clique em Create new secret key.", "Copie a chave (só aparece uma vez) e cole aqui. A cobrança vem do crédito da conta OpenAI."],
    verify: "Envie um áudio de teste no chat e veja se ele é transcrito.",
    risk: "Sem a chave (ou sem crédito) ficam parados a transcrição de áudios, a classificação de leads e a Luna.",
  },
  OPENAI_LUNA_AGENT_ID: {
    link: { label: "Abrir a OpenAI", url: "https://platform.openai.com" }, format: "Começa com agt_ seguido de letras e números.",
    steps: ["Entre em platform.openai.com.", "Abra Agents e clique no agente da Luna.", "Copie o ID do agente."],
    verify: "Converse com a Luna em um atendimento de teste.",
    risk: "Com o ID errado a Luna autônoma não responde com o agente treinado.",
  },
  OPENAI_TRANSCRIPTION_MODEL: {
    link: { label: "Ver modelos da OpenAI", url: "https://platform.openai.com/docs/models" }, format: "Nome exato do modelo. Padrão: gpt-4o-mini-transcribe.",
    steps: ["Consulte a lista de modelos de transcrição da OpenAI.", "Copie o nome exato do modelo desejado.", "Cole aqui. Na dúvida, mantenha o padrão."],
    verify: "Envie um áudio de teste e confira a transcrição.",
    risk: "Nome de modelo inexistente faz toda transcrição falhar.",
  },
  GOOGLE_SERVICE_ACCOUNT_EMAIL: {
    link: GOOGLE_CONSOLE, format: "Termina em .iam.gserviceaccount.com.",
    steps: ["Abra o Google Cloud Console e escolha o projeto do escritório.", "Vá em IAM e administrador → Contas de serviço.", "Copie o e-mail da conta usada pelo CRM. A pasta do Drive precisa estar compartilhada com esse e-mail."],
    verify: "Abra a página Google Drive no CRM e veja se as pastas carregam.",
    risk: "Com o e-mail errado o CRM não acessa o Drive do escritório.",
  },
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: {
    link: GOOGLE_CONSOLE, format: "Texto que começa com -----BEGIN PRIVATE KEY----- (campo private_key do JSON).",
    steps: ["No Google Cloud Console, abra a conta de serviço e a aba Chaves.", "Clique em Adicionar chave → Criar nova chave → JSON.", "Abra o arquivo baixado, copie o valor de private_key (inclusive as linhas BEGIN e END) e cole aqui. Apague o arquivo depois."],
    verify: "Abra a página Google Drive no CRM e veja se as pastas carregam.",
    risk: "Chave inválida impede qualquer acesso do CRM ao Drive. Nunca envie esse arquivo por mensagem.",
  },
  GOOGLE_DRIVE_FOLDER_ID: {
    link: { label: "Abrir o Google Drive", url: "https://drive.google.com" }, format: "Sequência de letras e números que vem depois de /folders/ na URL.",
    steps: ["Abra a pasta raiz do escritório no Google Drive.", "Olhe a barra de endereço: o ID é o trecho depois de /folders/.", "Copie só esse trecho e cole aqui."],
    verify: "Crie uma pasta de cliente de teste e veja se aparece nessa pasta.",
    risk: "ID errado cria as pastas de clientes no lugar errado ou impede a criação.",
  },
  GOOGLE_OAUTH_CLIENT_ID: {
    link: GOOGLE_CONSOLE, format: "Termina em .apps.googleusercontent.com.",
    steps: ["No Google Cloud Console, abra APIs e serviços → Credenciais.", "Abra o cliente OAuth do tipo Aplicativo da Web usado pelo CRM.", "Copie o “ID do cliente”."],
    verify: "Em Configurações, clique em Conectar Google Drive e conclua a autorização.",
    risk: "Com o ID errado ninguém consegue conectar a conta Google ao CRM.",
  },
  GOOGLE_OAUTH_CLIENT_SECRET: {
    link: GOOGLE_CONSOLE, format: "Começa com GOCSPX- seguido de letras e números.",
    steps: ["No mesmo cliente OAuth do Client ID, copie o campo “Chave secreta do cliente”.", "Se precisar de um novo segredo, crie-o ali e desative o antigo depois de trocar aqui."],
    verify: "Em Configurações, clique em Conectar Google Drive e conclua a autorização.",
    risk: "Segredo errado interrompe a conexão e a renovação do acesso ao Google.",
  },
  GOOGLE_OAUTH_REFRESH_TOKEN: {
    link: null, format: "Texto longo gerado pelo Google, começa com 1//.",
    steps: ["Não precisa copiar de lugar nenhum: ele é gerado sozinho.", "Em Configurações, clique em Conectar Google Drive e autorize com a conta do escritório.", "Só cole aqui manualmente se for forçar uma reconexão."],
    verify: "Abra a página Google Drive e a Agenda no CRM.",
    risk: "Sem ele, o CRM pede novo login do Google com frequência.",
  },
  WEBSHARE_USER: {
    link: { label: "Abrir o Webshare", url: "https://dashboard.webshare.io" }, format: "Nome de usuário do proxy, sem espaços.",
    steps: ["Entre no painel do Webshare.", "Abra Proxy → Rotating Residential → Proxy Settings.", "Copie o “Proxy Username”."],
    verify: "Em Controladoria, rode uma consulta de teste de um processo.",
    risk: "Sem o usuário correto as consultas externas (DJEN e DataJud) por IP rotativo falham.",
  },
  WEBSHARE_PASS: {
    link: { label: "Abrir o Webshare", url: "https://dashboard.webshare.io" }, format: "Senha do proxy, sem espaços.",
    steps: ["No Webshare, abra Proxy → Rotating Residential → Proxy Settings.", "Copie a “Proxy Password” (ou gere uma nova e use a nova aqui).", "Troque esta senha se ela vazar em log, print ou mensagem."],
    verify: "Em Controladoria, rode uma consulta de teste de um processo.",
    risk: "Senha errada derruba as consultas externas feitas pelo proxy.",
  },
  BOOTSTRAP_ADMIN_TOKEN: {
    link: null, format: "Senha longa e aleatória definida por você.",
    steps: ["Gere uma senha longa e aleatória.", "Guarde em um gerenciador de senhas.", "Cole aqui. Só é usada para criar o primeiro administrador."],
    verify: "Não há teste: o valor só é lido quando não existe nenhum administrador.",
    risk: "Se vazar enquanto não houver administrador, alguém poderia criar o primeiro acesso. Troque se houver suspeita.",
  },
  KARINY_WHATSAPP_PHONE: phone("Dra. Kariny", "relatório diário das 17h, relatório de contratos das 16h e resumo semanal de sexta"),
  THIAGO_WHATSAPP_PHONE: phone("Thiago", "relatório diário automático"),
  ADMIN_WHATSAPP_PHONE: phone("do Administrador", "relatório das 8h (junto com a Dra. Kariny e o Dr. Alysson) e o Painel do Responsável das 18h, que vai só para este número"),
  ALYSSON_WHATSAPP_PHONE: phone("Dr. Alysson", "relatório das 17h, de contratos das 16h e alerta imediato de intimação criminal"),
  API_HUB_ENCRYPTION_KEY: {
    link: null, format: "Chave longa e aleatória (mínimo 32 caracteres), definida no ambiente do Worker.",
    steps: ["Esta chave NÃO é trocada por esta tela: ela fica no ambiente do Worker (Cloudflare).", "Ela protege todos os outros secrets. Trocá-la sem recifrar os valores os torna ilegíveis.", "Para trocar, peça ao responsável técnico: é preciso recifrar os secrets antes."],
    verify: "Somente leitura aqui.",
    risk: "Perder ou trocar sem o procedimento correto impede o sistema de ler todos os secrets cifrados.",
  },
};

function phone(who: string, what: string): ApiHubSecretGuide {
  return {
    link: null, format: "Só dígitos, com 55 + DDD + número. Ex.: 5592999999999.",
    steps: [`Confirme o número de WhatsApp ${who} (o mesmo que recebe as mensagens).`, "Escreva só os dígitos: 55, DDD e número, sem espaços, parênteses ou traços.", "Cole aqui."],
    verify: `O próximo envio automático (${what}) chega nesse número.`,
    risk: "Número errado faz o relatório não chegar, ou chegar a outra pessoa.",
  };
}

const GENERIC: ApiHubSecretGuide = {
  link: null, format: "Cole exatamente como o serviço mostrou, sem espaços no começo ou no fim.",
  steps: ["Abra o painel ou a documentação do serviço dono desta credencial.", "Procure por “API Keys”, “Credenciais”, “Tokens” ou “Desenvolvedores”.", "Crie ou copie o valor e cole aqui. Se o serviço mostra o valor só uma vez, copie na hora."],
  verify: "Use a funcionalidade que depende deste valor e confira se funciona.",
  risk: "Valor errado ou expirado faz as chamadas ao serviço serem recusadas.",
};

const INTEGRATION: ApiHubSecretGuide = {
  link: null, format: "Token, chave ou campo extra de uma integração cadastrada em Integrações.",
  steps: ["Este valor pertence a uma integração: abra a categoria Integrações.", "Clique em Editar no cartão da integração e informe o novo token ou campo extra.", "Clique em Salvar e testar para conferir a conexão."],
  verify: "O cartão da integração mostra “Conectada” depois do teste.",
  risk: "Credencial errada ou vencida faz o serviço recusar as chamadas.",
};

export function guideFor(name: string): ApiHubSecretGuide {
  if (name.startsWith("INTEGRACAO_")) return INTEGRATION;
  return GUIDES[name] ?? GENERIC;
}
