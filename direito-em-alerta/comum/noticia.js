/* Direito em Alerta — página da notícia dentro do nosso site.

   Mostra manchete, resumo, crédito da fonte e o link da matéria completa. O
   texto integral NÃO é copiado: ele é do veículo que publicou, e reproduzi-lo
   aqui seria uso indevido de obra de terceiro. A leitura completa acontece no
   site da fonte.

   O endereço traz ?materia=<id>; os dados vêm de /api/noticias, a mesma lista
   que alimenta o carrossel. */

(function () {
  "use strict";

  var config = window.DA_CONFIG || {};
  var artigo = document.querySelector("[data-materia]");
  var estado = document.querySelector("[data-estado]");
  if (!artigo) return;

  /* Orientação do escritório por assunto. Texto informativo, sem promessa de
     resultado — a regra da OAB não admite captação nem garantia de êxito. */
  var ORIENTACOES = {
    "Direito bancário":
      "Empréstimos e financiamentos podem trazer seguros, tarifas e serviços que o consumidor não pediu. Vale conferir no contrato e no extrato se existe cobrança que você não autorizou, qual é o valor e desde quando ela aparece. A análise depende dos documentos de cada caso.",
    "Energia elétrica":
      "Interrupções no fornecimento e cobranças na conta de luz podem ser discutidas quando há prejuízo que o consumidor consiga demonstrar. Guarde faturas, protocolos de atendimento e registros do período em que faltou energia.",
    "Serviços essenciais":
      "Cobranças de água e de hidrômetro podem ser revistas quando não correspondem ao consumo registrado. Guarde as contas dos últimos meses, as leituras e os protocolos de reclamação na concessionária.",
    "Direito do consumidor":
      "Cobranças indevidas e falhas na prestação de serviço podem ser discutidas com base no Código de Defesa do Consumidor. Reúna o contrato, os comprovantes de pagamento e o histórico de atendimento antes de procurar orientação.",
  };

  var MENSAGENS = {
    "Direito bancário": "venda_casada",
    "Energia elétrica": "apagao_energia",
    "Serviços essenciais": "hidrometro",
    "Direito do consumidor": "geral",
  };

  function avisar(texto, comVoltar) {
    if (!estado) return;
    estado.innerHTML = "";
    var paragrafo = document.createElement("p");
    paragrafo.textContent = texto;
    estado.appendChild(paragrafo);
    if (comVoltar) {
      var voltar = document.createElement("a");
      voltar.className = "botao-ouro";
      voltar.href = "../index.html";
      voltar.textContent = "Voltar para a página inicial";
      estado.appendChild(voltar);
    }
    estado.hidden = false;
  }

  function dataLegivel(valor) {
    if (!valor) return "";
    var data = new Date(valor);
    if (isNaN(data.getTime())) return "";
    return data.toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
  }

  function urlSegura(valor) {
    if (typeof valor !== "string") return "";
    try {
      var url = new URL(valor, window.location.href);
      return url.protocol === "https:" || url.protocol === "http:" ? url.href : "";
    } catch (erro) {
      return "";
    }
  }

  function preencher(noticia) {
    document.title = noticia.titulo + " — Direito em Alerta";

    var categoria = artigo.querySelector("[data-categoria]");
    categoria.textContent = noticia.categoria || "Informação ao consumidor";

    artigo.querySelector("[data-titulo]").textContent = noticia.titulo;
    artigo.querySelector("[data-fonte]").textContent = noticia.fonte || "veículo de imprensa";

    var quando = dataLegivel(noticia.publicadaEm);
    artigo.querySelector("[data-data]").textContent = quando ? " • " + quando : "";

    var imagem = urlSegura(noticia.imagem);
    if (imagem) {
      var figura = artigo.querySelector("[data-figura]");
      var foto = artigo.querySelector("[data-imagem]");
      foto.src = imagem;
      foto.addEventListener("error", function () {
        figura.hidden = true;
      });
      figura.hidden = false;
    }

    var resumo = artigo.querySelector("[data-resumo]");
    if (noticia.resumo) resumo.textContent = noticia.resumo;
    else resumo.hidden = true;

    var original = urlSegura(noticia.url);
    var botaoFonte = artigo.querySelector("[data-link-original]");
    if (original) {
      botaoFonte.href = original;
      botaoFonte.firstChild.textContent = "Ler a matéria completa em " + (noticia.fonte || "a fonte") + " ";
    } else {
      botaoFonte.hidden = true;
    }

    artigo.querySelector("[data-orientacao]").textContent =
      ORIENTACOES[noticia.categoria] || ORIENTACOES["Direito do consumidor"];

    /* O botão de atendimento fala do assunto da notícia. O destinos.js já
       transformou [data-whatsapp] em link; aqui só trocamos o tema. */
    var botao = artigo.querySelector("[data-whatsapp]");
    var tema = MENSAGENS[noticia.categoria] || "geral";
    var numero = config.WHATSAPP_NUMERO;
    var mensagens = config.WHATSAPP_MENSAGENS || {};
    if (numero) {
      botao.href = "https://wa.me/" + numero + "?text=" + encodeURIComponent(mensagens[tema] || mensagens.geral || "");
      botao.target = "_blank";
      botao.rel = "noopener noreferrer";
    } else {
      botao.hidden = true;
    }

    artigo.hidden = false;
    if (estado) estado.hidden = true;
  }

  async function carregar() {
    var pedido = new URLSearchParams(window.location.search).get("materia");
    if (!pedido) {
      avisar("Não encontramos qual notícia você quer ver.", true);
      return;
    }
    try {
      var resposta = await fetch("/api/noticias", { headers: { Accept: "application/json" } });
      var dados = await resposta.json();
      if (!resposta.ok || !dados || !Array.isArray(dados.noticias)) throw new Error("resposta inesperada");
      var achada = dados.noticias.filter(function (noticia) {
        return noticia.id === pedido || noticia.url === pedido;
      })[0];
      if (!achada) {
        avisar("Esta notícia saiu da lista. As notícias são atualizadas várias vezes por dia.", true);
        return;
      }
      preencher(achada);
    } catch (erro) {
      avisar("Não foi possível carregar a notícia agora. Tente novamente em alguns instantes.", true);
    }
  }

  carregar();
})();
