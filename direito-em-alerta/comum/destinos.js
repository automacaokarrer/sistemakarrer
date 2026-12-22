/* Direito em Alerta — liga os botões aos destinos do config.js.
   Usado pelas duas páginas: o número, os perfis e os links de tema ficam
   num lugar só, e um destino vazio nunca vira link inventado. */

(function () {
  "use strict";

  var config = window.DA_CONFIG || {};

  /* ----------------------------------------------------- destinos ----- */

  function linkWhatsApp(chave) {
    var numero = config.WHATSAPP_NUMERO;
    if (!numero) return "";
    var mensagens = config.WHATSAPP_MENSAGENS || {};
    var texto = mensagens[chave] || mensagens.geral || "";
    return "https://wa.me/" + numero + (texto ? "?text=" + encodeURIComponent(texto) : "");
  }

  /* Botões de atendimento: sempre o WhatsApp do CRM, com a mensagem que
     identifica de onde a pessoa veio. */
  Array.prototype.forEach.call(document.querySelectorAll("[data-whatsapp]"), function (botao) {
    var url = linkWhatsApp(botao.getAttribute("data-whatsapp"));
    if (!url) return;
    botao.setAttribute("href", url);
    botao.setAttribute("target", "_blank");
    botao.setAttribute("rel", "noopener noreferrer");
  });

  /* Cada tema vai para a página própria quando ela existir; enquanto não
     existe, abre o WhatsApp já falando do assunto. Nunca um link inventado. */
  var destinoDoTema = {
    seguro_prestamista: config.LINK_SEGURO_PRESTAMISTA,
    tarifas_bancarias: config.LINK_TARIFAS_BANCARIAS,
    hidrometro: config.LINK_HIDROMETRO,
    apagao_energia: config.LINK_APAGAO_ENERGIA,
  };

  Array.prototype.forEach.call(document.querySelectorAll("[data-tema]"), function (acao) {
    var tema = acao.getAttribute("data-tema");
    var destino = destinoDoTema[tema];
    if (destino) {
      acao.setAttribute("href", destino);
      return;
    }
    var url = linkWhatsApp(tema);
    if (url) {
      acao.setAttribute("href", url);
      acao.setAttribute("target", "_blank");
      acao.setAttribute("rel", "noopener noreferrer");
    }
  });

  /* Link para a outra página pública, quando houver. */
  Array.prototype.forEach.call(document.querySelectorAll('[data-pagina="links"]'), function (link) {
    if (!config.LINK_PAGINA_DE_LINKS) return;
    link.setAttribute("href", config.LINK_PAGINA_DE_LINKS);
    link.hidden = false;
  });

  /* Redes sociais: o botão só aparece quando existe perfil configurado. */
  var redes = { instagram: config.INSTAGRAM_URL, facebook: config.FACEBOOK_URL };
  Array.prototype.forEach.call(document.querySelectorAll("[data-rede]"), function (link) {
    var url = redes[link.getAttribute("data-rede")];
    if (!url) return;
    link.setAttribute("href", url);
    link.setAttribute("target", "_blank");
    link.setAttribute("rel", "noopener noreferrer");
    link.hidden = false;
  });
})();
