/* Direito em Alerta — comportamento da página de links. */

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

  /* ---------------------------------------------------- notícias ------ */

  var secao = document.getElementById("noticias");
  var trilha = document.querySelector("[data-trilha]");
  var indicadores = document.querySelector("[data-indicadores]");
  var estado = document.querySelector("[data-estado-noticias]");
  var viewport = document.querySelector(".noticias__viewport");
  if (!secao || !trilha) return;

  var semMovimento = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var itens = [];
  var posicao = 0;
  var relogio = null;

  function porPagina() {
    var largura = window.innerWidth;
    if (largura <= 760) return 1;
    if (largura <= 1200) return 2;
    return 3;
  }

  function maximo() {
    return Math.max(0, itens.length - porPagina());
  }

  function escapar(texto) {
    var caixa = document.createElement("div");
    caixa.textContent = texto == null ? "" : String(texto);
    return caixa.innerHTML;
  }

  function dataLegivel(valor) {
    if (!valor) return "";
    var data = new Date(valor);
    if (isNaN(data.getTime())) return "";
    return data.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" });
  }

  /* Só aceita http(s): endereço vindo de fora nunca vira javascript: na página. */
  function urlSegura(valor) {
    if (typeof valor !== "string") return "";
    try {
      var url = new URL(valor, window.location.href);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (erro) {
      return "";
    }
  }

  function mostrarEsqueleto() {
    secao.hidden = false;
    trilha.innerHTML = "";
    for (var i = 0; i < 3; i += 1) {
      var item = document.createElement("li");
      item.className = "noticia noticia--esqueleto";
      item.innerHTML =
        '<div class="noticia__foto"></div><div class="noticia__texto"><div class="noticia__barra"></div><div class="noticia__barra"></div></div>';
      trilha.appendChild(item);
    }
  }

  function avisar(mensagem, comRetentar) {
    if (!estado) return;
    estado.hidden = !mensagem;
    estado.innerHTML = "";
    if (!mensagem) return;
    var texto = document.createElement("span");
    texto.textContent = mensagem;
    estado.appendChild(texto);
    if (comRetentar) {
      var botao = document.createElement("button");
      botao.type = "button";
      botao.textContent = "Tentar novamente";
      botao.addEventListener("click", carregar);
      estado.appendChild(botao);
    }
  }

  function desenhar() {
    trilha.innerHTML = "";
    itens.forEach(function (noticia) {
      var item = document.createElement("li");
      item.className = "noticia";
      var imagem = urlSegura(noticia.imagem);
      var link = urlSegura(noticia.url);
      var fonte = [noticia.fonte, dataLegivel(noticia.publicadaEm)].filter(Boolean).join(" • ");
      /* Nada de style= nem onerror= no HTML: o CSP da página bloqueia atributo
         inline, e já derrubou página nossa antes. Tudo por classe e listener. */
      item.innerHTML =
        '<div class="noticia__foto"></div>' +
        '<div class="noticia__texto">' +
        (noticia.categoria ? '<p class="noticia__categoria">' + escapar(noticia.categoria) + "</p>" : "") +
        '<h3 class="noticia__titulo">' + escapar(noticia.titulo) + "</h3>" +
        (fonte ? '<p class="noticia__fonte">' + escapar(fonte) + "</p>" : "") +
        (link
          ? '<a class="noticia__ler" href="' + escapar(link) + '" target="_blank" rel="noopener noreferrer external">Ler notícia ↗</a>'
          : "") +
        "</div>";

      var caixaFoto = item.querySelector(".noticia__foto");
      var foto = document.createElement("img");
      foto.setAttribute("loading", "lazy");
      foto.setAttribute("alt", "");
      if (imagem) {
        foto.src = imagem;
        /* imagem de terceiro que não carrega cai para a arte da marca */
        foto.addEventListener("error", function () {
          foto.src = "comum/imagens/logo.webp";
          foto.classList.add("noticia__foto--marca");
        });
      } else {
        foto.src = "comum/imagens/logo.webp";
        foto.classList.add("noticia__foto--marca");
      }
      caixaFoto.appendChild(foto);
      trilha.appendChild(item);
    });
    montarIndicadores();
    irPara(0);
  }

  function montarIndicadores() {
    if (!indicadores) return;
    indicadores.innerHTML = "";
    var total = maximo() + 1;
    for (var i = 0; i < total; i += 1) {
      (function (indice) {
        var ponto = document.createElement("button");
        ponto.type = "button";
        ponto.className = "noticias__indicador";
        ponto.setAttribute("role", "tab");
        ponto.setAttribute("aria-label", "Notícia " + (indice + 1));
        ponto.addEventListener("click", function () {
          irPara(indice);
        });
        indicadores.appendChild(ponto);
      })(i);
    }
  }

  function irPara(indice) {
    var limite = maximo();
    posicao = Math.max(0, Math.min(indice, limite));
    var cartao = trilha.querySelector(".noticia");
    if (!cartao) return;
    var passo = cartao.getBoundingClientRect().width + 16;
    trilha.style.transform = "translateX(" + -(posicao * passo) + "px)";
    Array.prototype.forEach.call(indicadores ? indicadores.children : [], function (ponto, i) {
      ponto.setAttribute("aria-selected", i === posicao ? "true" : "false");
    });
    Array.prototype.forEach.call(document.querySelectorAll(".noticias__seta"), function (seta) {
      var passoDaSeta = Number(seta.getAttribute("data-passo"));
      seta.disabled = (passoDaSeta < 0 && posicao === 0) || (passoDaSeta > 0 && posicao === limite);
    });
  }

  function andar(passo) {
    var limite = maximo();
    var destino = posicao + passo;
    if (destino > limite) destino = 0;
    if (destino < 0) destino = limite;
    irPara(destino);
  }

  function ligarRelogio() {
    if (semMovimento || itens.length <= porPagina()) return;
    pararRelogio();
    relogio = window.setInterval(function () {
      andar(1);
    }, 5000);
  }

  function pararRelogio() {
    if (relogio) window.clearInterval(relogio);
    relogio = null;
  }

  Array.prototype.forEach.call(document.querySelectorAll(".noticias__seta"), function (seta) {
    seta.addEventListener("click", function () {
      andar(Number(seta.getAttribute("data-passo")));
      ligarRelogio();
    });
  });

  if (viewport) {
    viewport.addEventListener("keydown", function (evento) {
      if (evento.key === "ArrowRight") {
        evento.preventDefault();
        andar(1);
      } else if (evento.key === "ArrowLeft") {
        evento.preventDefault();
        andar(-1);
      }
    });

    var inicioX = null;
    viewport.addEventListener(
      "touchstart",
      function (evento) {
        inicioX = evento.touches[0].clientX;
        pararRelogio();
      },
      { passive: true }
    );
    viewport.addEventListener(
      "touchend",
      function (evento) {
        if (inicioX === null) return;
        var diferenca = evento.changedTouches[0].clientX - inicioX;
        if (Math.abs(diferenca) > 40) andar(diferenca < 0 ? 1 : -1);
        inicioX = null;
        ligarRelogio();
      },
      { passive: true }
    );
  }

  secao.addEventListener("mouseenter", pararRelogio);
  secao.addEventListener("mouseleave", ligarRelogio);
  secao.addEventListener("focusin", pararRelogio);
  secao.addEventListener("focusout", ligarRelogio);

  var redimensionar = null;
  window.addEventListener("resize", function () {
    if (redimensionar) window.clearTimeout(redimensionar);
    redimensionar = window.setTimeout(function () {
      if (!itens.length) return;
      montarIndicadores();
      irPara(posicao);
    }, 150);
  });

  /* Sem endpoint não há notícia para mostrar — a seção some em vez de exibir
     exemplo. Nada de notícia inventada na página. */
  async function carregar() {
    if (!config.ENDPOINT_NOTICIAS) {
      secao.hidden = true;
      return;
    }
    avisar("", false);
    mostrarEsqueleto();
    try {
      var resposta = await fetch(config.ENDPOINT_NOTICIAS, { headers: { Accept: "application/json" } });
      var dados = await resposta.json();
      var lista = dados && Array.isArray(dados.noticias) ? dados.noticias : null;
      if (!resposta.ok || !lista) throw new Error("resposta inesperada");
      itens = lista
        .filter(function (noticia) {
          return noticia && typeof noticia.titulo === "string" && noticia.titulo.trim();
        })
        .sort(function (a, b) {
          return new Date(b.publicadaEm || 0) - new Date(a.publicadaEm || 0);
        })
        .filter(function (noticia, indice, todas) {
          /* sem repetir a mesma matéria */
          return (
            todas.findIndex(function (outra) {
              return (outra.id && outra.id === noticia.id) || outra.url === noticia.url;
            }) === indice
          );
        });
      if (!itens.length) {
        secao.hidden = true;
        return;
      }
      secao.hidden = false;
      desenhar();
      ligarRelogio();
    } catch (erro) {
      trilha.innerHTML = "";
      secao.hidden = false;
      avisar("Não foi possível carregar as notícias.", true);
    }
  }

  carregar();
})();
