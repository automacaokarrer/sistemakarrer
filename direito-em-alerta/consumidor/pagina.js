/* Direito em Alerta — comportamento da landing de venda casada.
   Sem dependência externa e sem segredo: tudo o que está aqui roda no navegador. */

(function () {
  "use strict";

  var config = window.DA_CONFIG || {};
  var formulario = document.getElementById("formulario-analise");
  if (!formulario) return;

  var botao = formulario.querySelector(".formulario__enviar");
  var estado = formulario.querySelector("[data-estado]");
  var campoTipo = formulario.querySelector("#tipo");
  var blocoOutro = formulario.querySelector("[data-campo-outro]");
  var campoOutro = formulario.querySelector("#tipo-outro");
  var campoArquivo = formulario.querySelector("#arquivo");
  var listaAnexos = formulario.querySelector("[data-lista-anexos]");

  var LIMITE_POR_ARQUIVO = 10 * 1024 * 1024; /* 10 MB; o servidor confere de novo */
  var LIMITE_TOTAL = 25 * 1024 * 1024;
  var TIPOS_ACEITOS = ["application/pdf", "image/jpeg", "image/png"];

  /* Chave de idempotência: o mesmo preenchimento não vira dois leads se a
     pessoa clicar duas vezes ou a rede falhar no meio. */
  var chaveEnvio = criarChave();

  function criarChave() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return "da-" + Date.now() + "-" + Math.random().toString(16).slice(2);
  }

  /* ---------------------------------------------------------------- erros */

  function mostrarErro(nome, mensagem) {
    var alvo = formulario.querySelector('[data-erro-de="' + nome + '"]');
    var campo = formulario.querySelector("#" + nome);
    if (alvo) {
      alvo.textContent = mensagem;
      alvo.hidden = !mensagem;
    }
    if (campo) {
      if (mensagem) campo.setAttribute("aria-invalid", "true");
      else campo.removeAttribute("aria-invalid");
    }
  }

  function limparErros() {
    ["nome", "whatsapp", "cidade", "instituicao", "tipo", "arquivo", "consentimento"].forEach(function (nome) {
      mostrarErro(nome, "");
    });
  }

  function avisar(mensagem, tom) {
    if (!estado) return;
    estado.textContent = mensagem;
    estado.hidden = !mensagem;
    if (tom) estado.setAttribute("data-tom", tom);
    else estado.removeAttribute("data-tom");
  }

  /* -------------------------------------------------------------- telefone */

  function somenteDigitos(valor) {
    return (valor || "").replace(/\D+/g, "");
  }

  /* Devolve o número em E.164 (+55DDDNÚMERO) ou null se não for um celular
     brasileiro válido. Aceita o que a pessoa digitar com ou sem máscara. */
  function normalizarTelefone(valor) {
    var digitos = somenteDigitos(valor);
    if (digitos.indexOf("55") === 0 && digitos.length >= 12) digitos = digitos.slice(2);
    if (digitos.length === 10) {
      /* fixo ou celular antigo sem o nono dígito: completa quando for celular */
      if (/^[2-5]/.test(digitos.slice(2, 3))) return null;
      digitos = digitos.slice(0, 2) + "9" + digitos.slice(2);
    }
    if (digitos.length !== 11) return null;
    var ddd = parseInt(digitos.slice(0, 2), 10);
    if (!(ddd >= 11 && ddd <= 99)) return null;
    if (digitos.charAt(2) !== "9") return null;
    return "+55" + digitos;
  }

  function mascararTelefone(valor) {
    var d = somenteDigitos(valor).slice(0, 11);
    if (d.length <= 2) return d;
    if (d.length <= 7) return "(" + d.slice(0, 2) + ") " + d.slice(2);
    if (d.length <= 10) return "(" + d.slice(0, 2) + ") " + d.slice(2, 3) + " " + d.slice(3, 7) + "-" + d.slice(7);
    return "(" + d.slice(0, 2) + ") " + d.slice(2, 3) + " " + d.slice(3, 7) + "-" + d.slice(7);
  }

  var entradaTelefone = formulario.querySelector("#whatsapp");
  if (entradaTelefone) {
    entradaTelefone.addEventListener("input", function () {
      var posicaoFinal = entradaTelefone.selectionStart === entradaTelefone.value.length;
      entradaTelefone.value = mascararTelefone(entradaTelefone.value);
      if (posicaoFinal) entradaTelefone.setSelectionRange(entradaTelefone.value.length, entradaTelefone.value.length);
    });
  }

  /* ----------------------------------------------------- tipo "Outro" */

  if (campoTipo && blocoOutro) {
    campoTipo.addEventListener("change", function () {
      var ehOutro = campoTipo.value === "outro";
      blocoOutro.hidden = !ehOutro;
      if (campoOutro) campoOutro.required = ehOutro;
      if (ehOutro && campoOutro) campoOutro.focus();
    });
  }

  /* ------------------------------------------------------------- anexos */

  function descreverTamanho(bytes) {
    if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + " kB";
    return (bytes / (1024 * 1024)).toFixed(1).replace(".", ",") + " MB";
  }

  function conferirAnexos(exigindo) {
    if (!campoArquivo || !campoArquivo.files) return true;
    var arquivos = Array.prototype.slice.call(campoArquivo.files);
    if (exigindo && !arquivos.length) {
      /* Sem contrato não há análise: o anexo é o filtro do atendimento. */
      mostrarErro("arquivo", "Anexe o contrato, a apólice ou o comprovante da cobrança.");
      return false;
    }
    var total = 0;
    for (var i = 0; i < arquivos.length; i += 1) {
      var arquivo = arquivos[i];
      total += arquivo.size;
      if (TIPOS_ACEITOS.indexOf(arquivo.type) === -1) {
        mostrarErro("arquivo", "Envie apenas PDF, JPG ou PNG. O arquivo “" + arquivo.name + "” não é aceito.");
        return false;
      }
      if (arquivo.size > LIMITE_POR_ARQUIVO) {
        mostrarErro("arquivo", "Cada arquivo precisa ter até 10 MB. “" + arquivo.name + "” está maior.");
        return false;
      }
    }
    if (total > LIMITE_TOTAL) {
      mostrarErro("arquivo", "A soma dos anexos passou de 25 MB. Envie os principais agora e o resto no WhatsApp.");
      return false;
    }
    mostrarErro("arquivo", "");
    return true;
  }

  if (campoArquivo && listaAnexos) {
    campoArquivo.addEventListener("change", function () {
      listaAnexos.innerHTML = "";
      var arquivos = Array.prototype.slice.call(campoArquivo.files || []);
      arquivos.forEach(function (arquivo) {
        var item = document.createElement("li");
        item.textContent = arquivo.name + " • " + descreverTamanho(arquivo.size);
        listaAnexos.appendChild(item);
      });
      conferirAnexos();
    });
  }

  /* --------------------------------------------------------- validação */

  function lerDados() {
    var dados = new FormData(formulario);
    return {
      nome: (dados.get("nome") || "").toString().trim(),
      whatsapp: (dados.get("whatsapp") || "").toString().trim(),
      cidade: (dados.get("cidade") || "").toString().trim(),
      instituicao: (dados.get("instituicao") || "").toString().trim(),
      tipo: (dados.get("tipo") || "").toString(),
      tipoOutro: (dados.get("tipoOutro") || "").toString().trim(),
      consentimento: formulario.querySelector("#consentimento").checked,
    };
  }

  function validar(valores) {
    var ok = true;
    limparErros();

    if (valores.nome.length < 3 || valores.nome.indexOf(" ") === -1) {
      mostrarErro("nome", "Informe seu nome completo.");
      ok = false;
    }

    var telefone = normalizarTelefone(valores.whatsapp);
    if (!telefone) {
      mostrarErro("whatsapp", "Informe um celular com DDD, por exemplo (92) 9 8888-7777.");
      ok = false;
    }

    if (valores.cidade.length < 2) {
      mostrarErro("cidade", "Informe sua cidade.");
      ok = false;
    }

    if (valores.instituicao.length < 2) {
      mostrarErro("instituicao", "Informe o banco ou a financeira.");
      ok = false;
    }

    if (!valores.tipo) {
      mostrarErro("tipo", "Escolha o tipo de empréstimo.");
      ok = false;
    } else if (valores.tipo === "outro" && valores.tipoOutro.length < 3) {
      mostrarErro("tipo", "Descreva qual é o tipo de empréstimo.");
      ok = false;
    }

    if (!valores.consentimento) {
      mostrarErro("consentimento", "É preciso autorizar o contato por WhatsApp.");
      ok = false;
    }

    if (!conferirAnexos(true)) ok = false;

    if (!ok) {
      var primeiro = formulario.querySelector('[aria-invalid="true"]');
      if (primeiro) primeiro.focus();
    }

    return ok ? telefone : null;
  }

  /* --------------------------------------------------------- WhatsApp */

  function textoDoTipo(valores) {
    var rotulos = {
      consignado_inss: "Consignado — INSS",
      consignado_servidor: "Consignado — servidor público",
      emprestimo_pessoal: "Empréstimo pessoal",
      cartao_consignado: "Cartão consignado",
      financiamento: "Financiamento",
    };
    if (valores.tipo === "outro") return valores.tipoOutro;
    return rotulos[valores.tipo] || valores.tipo;
  }

  function montarMensagem(valores) {
    var mensagens = config.WHATSAPP_MENSAGENS || {};
    var linhas = [
      mensagens.venda_casada || "Olá! Vim pela página do seguro prestamista e quero conferir meu contrato.",
      "",
      "Nome: " + valores.nome,
      "Cidade: " + valores.cidade,
      "Banco/financeira: " + valores.instituicao,
      "Tipo de empréstimo: " + textoDoTipo(valores),
    ];
    if (campoArquivo && campoArquivo.files && campoArquivo.files.length) {
      linhas.push("");
      linhas.push("Vou anexar " + campoArquivo.files.length + " documento(s) aqui na conversa.");
    }
    return linhas.join("\n");
  }

  function abrirWhatsApp(valores) {
    var numero = config.WHATSAPP_NUMERO;
    if (!numero) {
      avisar("O atendimento por WhatsApp ainda não está configurado nesta página.", "erro");
      return false;
    }
    var url = "https://wa.me/" + numero + "?text=" + encodeURIComponent(montarMensagem(valores));
    window.open(url, "_blank", "noopener");
    return true;
  }

  /* ------------------------------------------------------------- envio */

  function travarBotao(travado, rotulo) {
    if (!botao) return;
    botao.disabled = travado;
    if (rotulo) botao.textContent = rotulo;
  }

  async function enviarParaServidor(valores, telefone) {
    var corpo = new FormData();
    corpo.append("origem", "venda_casada");
    corpo.append("idempotencyKey", chaveEnvio);
    corpo.append("nome", valores.nome);
    corpo.append("whatsapp", telefone);
    corpo.append("cidade", valores.cidade);
    corpo.append("instituicao", valores.instituicao);
    corpo.append("tipo", valores.tipo === "outro" ? valores.tipoOutro : valores.tipo);
    corpo.append("consentimento", "1");
    corpo.append("consentimentoTexto", formulario.querySelector('label[for="consentimento"]').textContent.trim());
    corpo.append("consentimentoEm", new Date().toISOString());
    corpo.append("paginaUrl", window.location.href);
    /* honeypot: preenchido só por robô */
    corpo.append("assunto", formulario.querySelector("#assunto") ? formulario.querySelector("#assunto").value : "");
    if (campoArquivo && campoArquivo.files) {
      Array.prototype.slice.call(campoArquivo.files).forEach(function (arquivo) {
        corpo.append("arquivos", arquivo, arquivo.name);
      });
    }

    var resposta = await fetch(config.ENDPOINT_LEAD, { method: "POST", body: corpo });
    var dados = null;
    try {
      dados = await resposta.json();
    } catch (erro) {
      dados = null;
    }
    /* O servidor precisa dizer que gravou. Resposta sem forma conhecida não
       vale como sucesso — nunca confirmar atendimento que não aconteceu. */
    if (!resposta.ok || !dados || dados.ok !== true) {
      var detalhe = dados && typeof dados.erro === "string" ? dados.erro : null;
      throw new Error(detalhe || "resposta inesperada do servidor");
    }
    return dados;
  }

  formulario.addEventListener("submit", async function (evento) {
    evento.preventDefault();
    avisar("", null);

    var valores = lerDados();
    var telefone = validar(valores);
    if (!telefone) return;

    var rotuloOriginal = botao ? botao.innerHTML : "";

    if (!config.ENDPOINT_LEAD) {
      /* Sem backend configurado a página não finge que gravou o lead:
         leva a pessoa ao WhatsApp com os dados já escritos. */
      if (abrirWhatsApp(valores)) {
        avisar("Abrimos o WhatsApp com seus dados preenchidos. Envie a mensagem e anexe o contrato na conversa — é o documento que a equipe precisa para analisar.", "ok");
      }
      return;
    }

    travarBotao(true, "Enviando…");
    try {
      await enviarParaServidor(valores, telefone);
      chaveEnvio = criarChave();
      formulario.reset();
      if (listaAnexos) listaAnexos.innerHTML = "";
      if (blocoOutro) blocoOutro.hidden = true;
      avisar("Recebemos sua solicitação. Em breve o atendimento entra em contato pelo WhatsApp informado.", "ok");
    } catch (erro) {
      avisar(
        "Não conseguimos enviar agora. Tente novamente em alguns instantes ou fale direto no WhatsApp — seus dados não foram perdidos.",
        "erro"
      );
    } finally {
      travarBotao(false);
      if (botao) botao.innerHTML = rotuloOriginal;
    }
  });
})();
