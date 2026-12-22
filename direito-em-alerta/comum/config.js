/* Direito em Alerta — configuração única de destinos (Figma, frame 28:24).
   Nenhum outro arquivo deve conter número, link ou endpoint cravado.
   Nada de segredo aqui: este arquivo vai para o navegador do visitante. */

window.DA_CONFIG = {
  /* WhatsApp de atendimento. Número da instância principal do CRM (tráfego).
     Formato E.164 sem sinais, como o wa.me exige. */
  WHATSAPP_NUMERO: "5592984036203",

  /* Mensagem inicial de cada botão. O texto identifica de onde veio o contato:
     é por ele que o CRM reconhece o lead da página. Não alterar sem alinhar
     com a regra de origem no servidor. */
  WHATSAPP_MENSAGENS: {
    venda_casada: "Olá! Vim pela página do seguro prestamista e quero conferir meu contrato.",
    tarifas_bancarias: "Olá! Vim pela página de links e quero falar sobre tarifas bancárias.",
    hidrometro: "Olá! Vim pela página de links e quero falar sobre cobrança de hidrômetro.",
    apagao_energia: "Olá! Vim pela página de links e quero falar sobre apagão de energia.",
    geral: "Olá! Vim pela página do Direito em Alerta e quero orientação.",
  },

  /* Perfis oficiais. Enquanto estiverem vazios, o botão correspondente
     não é exibido — nunca apontar para link inventado. */
  INSTAGRAM_URL: "https://www.instagram.com/direitoemalertaam/",
  FACEBOOK_URL: "https://www.facebook.com/direitoemalertaam",

  /* Destinos dos temas da página de links. Vazio = o card abre o WhatsApp
     com a mensagem do tema acima, em vez de um link que não existe. */
  LINK_PAGINA_DE_LINKS: "https://links.crmkarrer.com.br/",
  LINK_SEGURO_PRESTAMISTA: "https://consumidor.crmkarrer.com.br/",
  LINK_TARIFAS_BANCARIAS: "",
  LINK_HIDROMETRO: "",
  LINK_APAGAO_ENERGIA: "",

  /* Serviço oficial do INSS (não autenticamos nada aqui). */
  LINK_MEU_INSS: "https://meu.inss.gov.br/",
  LINK_FONTE_INSS: "https://www.gov.br/pt-br/servicos/emitir-extrato-de-emprestimo-consignado",

  /* Backend. Enquanto vazio, o formulário continua funcionando: ele monta a
     mensagem e manda a pessoa para o WhatsApp, sem fingir que gravou lead. */
  ENDPOINT_LEAD: "",
  /* Pages Function da própria página de links (mesma origem). */
  ENDPOINT_NOTICIAS: "/api/noticias",
};
