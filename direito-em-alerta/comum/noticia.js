/* Direito em Alerta — página da notícia dentro do nosso site.

   A página existe para o leitor entender o caso e falar com a equipe. Por isso
   a ação principal é o WhatsApp, em destaque no começo e no fim; o link para o
   veículo fica como crédito, no rodapé do texto.

   O texto integral NÃO é copiado: ele é do veículo que publicou, e reproduzi-lo
   aqui seria uso indevido de obra de terceiro.

   Tom exigido pela OAB (Provimento 205/2021): informação, sem promessa de
   resultado e sem captação. Nada de "vítima", "processe" ou "receba". */

(function () {
  "use strict";

  var config = window.DA_CONFIG || {};
  var artigo = document.querySelector("[data-materia]");
  var estado = document.querySelector("[data-estado]");
  if (!artigo) return;

  var ASSUNTOS = {
    "Direito bancário": {
      chamada: "Encontrou cobrança parecida no seu empréstimo?",
      tema: "venda_casada",
      mostra: [
        "Seguro, tarifa ou serviço embutido no empréstimo sem que o cliente tenha pedido é cobrança que pode ser questionada.",
        "A discussão se apoia no que está escrito no contrato e no que foi efetivamente descontado do benefício ou da conta.",
        "O que decide o caso é a documentação: contrato, extrato e comprovantes da cobrança.",
      ],
      conferir: [
        "Apareceu um seguro no contrato do empréstimo que você não pediu?",
        "O valor que caiu na conta veio menor do que o combinado?",
        "Há desconto mensal que você não reconhece no benefício ou na conta?",
        "O banco condicionou a liberação do crédito à contratação de outro produto?",
      ],
    },
    "Energia elétrica": {
      chamada: "Teve prejuízo com a falta de energia?",
      tema: "apagao_energia",
      mostra: [
        "Falha no fornecimento com prejuízo que o consumidor consiga demonstrar pode ser levada ao Judiciário.",
        "Cobrança fora do padrão de consumo também pode ser contestada junto à concessionária e ao Procon.",
        "Faturas, protocolos de atendimento e registros do período sustentam o pedido.",
      ],
      conferir: [
        "Ficou sem energia por horas e perdeu alimentos, remédios ou equipamentos?",
        "A conta veio muito acima do seu consumo habitual?",
        "Você registrou protocolo de reclamação na concessionária?",
        "Guardou as faturas dos últimos meses?",
      ],
    },
    "Serviços essenciais": {
      chamada: "A sua conta de água também não bate com o consumo?",
      tema: "hidrometro",
      mostra: [
        "Cobrança de água que não corresponde ao consumo registrado pode ser revista.",
        "Troca de hidrômetro, estimativa de consumo e reajuste fora da regra são pontos que costumam ser discutidos.",
        "As contas dos últimos meses e os protocolos de reclamação são a base da análise.",
      ],
      conferir: [
        "Já pagou três ou mais contas com valor acima do normal?",
        "A leitura do hidrômetro bate com o que vem na conta?",
        "Houve troca de medidor ou cobrança por estimativa?",
        "Você tem os protocolos das reclamações que fez?",
      ],
    },
    "Direito do consumidor": {
      chamada: "Passou por situação parecida?",
      tema: "geral",
      mostra: [
        "Cobrança indevida e falha na prestação do serviço podem ser discutidas com base no Código de Defesa do Consumidor.",
        "O histórico de atendimento e os comprovantes de pagamento costumam ser decisivos.",
        "Cada caso depende dos documentos reunidos pelo consumidor.",
      ],
      conferir: [
        "Você foi cobrado por algo que não contratou?",
        "Guardou contrato, comprovantes e protocolos?",
        "A empresa deu resposta formal à sua reclamação?",
        "O problema se repetiu em mais de um mês?",
      ],
    },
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

  function preencherLista(seletor, textos, classe) {
    var lista = artigo.querySelector(seletor);
    lista.innerHTML = "";
    textos.forEach(function (texto) {
      var item = document.createElement("li");
      if (classe) item.className = classe;
      item.textContent = texto;
      lista.appendChild(item);
    });
  }

  function preencher(noticia) {
    var assunto = ASSUNTOS[noticia.categoria] || ASSUNTOS["Direito do consumidor"];

    document.title = noticia.titulo + " — Direito em Alerta";
    artigo.querySelector("[data-categoria]").textContent = noticia.categoria || "Informação ao consumidor";
    artigo.querySelector("[data-titulo]").textContent = noticia.titulo;

    var fonte = noticia.fonte || "veículo de imprensa";
    var quando = dataLegivel(noticia.publicadaEm);
    artigo.querySelector("[data-fonte]").textContent = fonte;
    artigo.querySelector("[data-data]").textContent = quando ? " • " + quando : "";
    artigo.querySelector("[data-fonte-rodape]").textContent = fonte;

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

    artigo.querySelector("[data-chamada-titulo]").textContent = assunto.chamada;
    preencherLista("[data-mostra]", assunto.mostra);
    preencherLista("[data-conferir]", assunto.conferir);

    var original = urlSegura(noticia.url);
    var credito = artigo.querySelector("[data-link-original]");
    if (original) credito.href = original;
    else credito.closest(".materia__fonte-credito").hidden = true;

    /* Os dois botões levam ao WhatsApp do atendimento, com a mensagem do tema:
       é assim que o CRM reconhece de onde veio o contato. */
    var numero = config.WHATSAPP_NUMERO;
    var mensagens = config.WHATSAPP_MENSAGENS || {};
    var texto = mensagens[assunto.tema] || mensagens.geral || "";
    Array.prototype.forEach.call(artigo.querySelectorAll("[data-whatsapp]"), function (botao) {
      if (!numero) {
        botao.hidden = true;
        return;
      }
      botao.href = "https://wa.me/" + numero + "?text=" + encodeURIComponent(texto);
      botao.target = "_blank";
      botao.rel = "noopener noreferrer";
    });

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
