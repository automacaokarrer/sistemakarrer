/* GET /api/noticias — notícias de direito bancário e de consumo, do jeito que o
   escritório quer: banco condenado a indenizar, seguro prestamista, consignado,
   energia e água em Manaus. Roda como Cloudflare Pages Function na própria
   página (mesma origem, sem CORS, sem tocar no Worker do CRM).

   Duas origens de material:
   1) BUSCAS no RSS de notícias do Bing. A busca já define o assunto, então o
      item entra pelo que foi pesquisado — é o que garante notícia de banco
      condenado em vez de notícia jurídica genérica. (O Google Notícias foi
      descartado: ele esconde o endereço do veículo e devolve a mesma imagem
      genérica para todas as matérias.)
   2) FEEDS fixos de veículos, que passam por um classificador por palavra.

   Nunca inventa notícia: título, fonte, data e link vêm do feed, e o link leva
   à matéria original. `?recarregar=1` pula o cache. */

const BUSCAS = [
  /* Buscas simples de propósito: o RSS do Bing devolve vazio quando a consulta
     tem parênteses e OR. Cada uma vira um pedido próprio, em paralelo. */
  {
    categoria: "Direito bancário",
    peso: 10,
    termos: '"condenado a indenizar" banco',
    exigir: [["condenad", "indeniz"], ["banco", "financeira", "bradesco", "itaú", "itau", "santander", "caixa econômica", "nubank", "inter", "c6", "bmg", "pan", "crefisa", "sicredi", "sicoob", "mercantil", "consignado", "cartão", "financiamento", "empréstimo"]],
  },
  {
    categoria: "Direito bancário",
    peso: 10,
    termos: '"seguro prestamista"',
    exigir: [["prestamista"]],
  },
  {
    categoria: "Direito bancário",
    peso: 10,
    termos: '"venda casada" banco',
    exigir: [["venda casada"]],
  },
  {
    categoria: "Direito bancário",
    peso: 9,
    termos: '"empréstimo consignado" fraude',
    exigir: [["consignado"], ["condenad", "indeniz", "justiça", "liminar", "ação civil", "procon", "multa", "decisão", "sentença", "abusiv", "indevid"]],
  },
  {
    categoria: "Direito bancário",
    peso: 9,
    termos: 'consignado "descontos indevidos"',
    exigir: [["consignado", "benefício", "aposentad"], ["indevid", "condenad", "indeniz", "fraude", "golpe"]],
  },
  {
    categoria: "Direito bancário",
    peso: 9,
    termos: '"dano moral" banco condenado',
    exigir: [["dano moral", "condenad", "indeniz"], ["banco", "financeira", "bradesco", "itaú", "itau", "santander", "caixa econômica", "nubank", "inter", "c6", "bmg", "pan", "crefisa", "sicredi", "sicoob", "mercantil", "consignado", "cartão", "financiamento", "empréstimo"]],
  },
  {
    categoria: "Direito bancário",
    peso: 8,
    termos: '"tarifas bancárias" justiça',
    exigir: [["tarifa", "juros"], ["banco", "financeira", "bradesco", "itaú", "itau", "santander", "caixa econômica", "nubank", "inter", "c6", "bmg", "pan", "crefisa", "sicredi", "sicoob", "mercantil", "consignado", "cartão", "financiamento", "empréstimo"]],
  },
  {
    categoria: "Energia elétrica",
    peso: 9,
    local: true,
    termos: '"Âmbar Energia" justiça',
    exigir: [["condenad", "indeniz", "justiça", "liminar", "ação civil", "procon", "multa", "decisão", "sentença", "abusiv", "indevid"], ["energia", "luz", "âmbar", "ambar"]],
  },
  {
    categoria: "Energia elétrica",
    peso: 8,
    local: true,
    termos: '"apagão" Manaus energia',
    exigir: [["apagão", "falta de energia", "condenad", "indeniz", "prejuízo"], ["manaus", "amazonas", "energia"]],
  },
  {
    categoria: "Serviços essenciais",
    peso: 9,
    local: true,
    termos: '"Águas de Manaus"',
    exigir: [["condenad", "indeniz", "justiça", "liminar", "ação civil", "procon", "multa", "decisão", "sentença", "abusiv", "indevid"], ["água", "hidrômetro", "saneamento", "esgoto"]],
  },
  {
    categoria: "Serviços essenciais",
    peso: 9,
    termos: 'hidrômetro "cobrança indevida"',
    exigir: [["hidrômetro", "água"], ["indevid", "condenad", "indeniz", "justiça", "procon"]],
  },
  {
    categoria: "Direito do consumidor",
    peso: 8,
    local: true,
    termos: 'Procon Manaus banco',
    exigir: [["procon", "condenad", "indeniz", "cobrança indevida"], ["banco", "consumidor", "energia", "água", "cobrança"]],
  },
];

/* Veículos lidos direto, para não depender de uma fonte só. */
const FEEDS = [
  { nome: "Consultor Jurídico", url: "https://www.conjur.com.br/rss.xml", local: false },
  { nome: "g1 Amazonas", url: "https://g1.globo.com/rss/g1/am/amazonas/", local: true },
  { nome: "A Crítica", url: "https://www.acritica.com/rss", local: true },
  { nome: "D24AM", url: "https://d24am.com/feed/", local: true },
  { nome: "Amazonas Atual", url: "https://amazonasatual.com.br/feed/", local: true },
];

/* Para os feeds fixos: termo forte do assunto (o item entra) e apoio (soma). */
const ASSUNTOS = [
  {
    categoria: "Direito bancário",
    peso: 10,
    fortes: [
      "seguro prestamista", "venda casada", "consignado", "juros abusivos", "tarifa bancária",
      "tarifas bancárias", "cobrança indevida", "descontos indevidos", "desconto indevido",
      "superendivida", "fraude bancária", "negativação indevida", "banco é condenado",
      "banco condenado", "condenado a indenizar", "condenada a indenizar",
    ],
  },
  {
    categoria: "Energia elétrica",
    peso: 9,
    fortes: ["apagão", "falta de energia", "corte de energia", "conta de luz", "amazonas energia", "âmbar energia", "tarifa de energia"],
    exigirTambem: ["apagão", "falta de energia", "corte de energia", "condenad", "indeniz", "justiça", "liminar", "procon", "cobrança indevida", "multa", "reajuste", "tarifa"],
  },
  {
    categoria: "Serviços essenciais",
    peso: 9,
    fortes: ["hidrômetro", "águas de manaus", "conta de água", "falta de água", "corte de água", "tarifa de água"],
    exigirTambem: ["falta de água", "corte de água", "condenad", "indeniz", "justiça", "liminar", "procon", "cobrança indevida", "multa", "reajuste", "hidrômetro"],
  },
];

/* Conteúdo pago e revista de negócios não são notícia de direito. */
const BLOQUEIOS = [
  "top of mind", "patrocinad", "publieditorial", "sorteio", "concurso cultural", "horóscopo",
  "confiança do consumidor", "intenção de consumo", "índice de confiança", "marketing",
  "branding", "experiência do cliente", "black friday", "genz", "geração z", "case de sucesso",
  "cesta básica", "obras de expansão", "unidades móveis", "manutenção preventiva", "mutirão",
  "desconto em dívidas", "âmbar facilita", "renegociação", "negociação de dívidas", "feirão",
  /* "voltou ao normal" não é notícia de direito do consumidor */
  "restabelecid", "normalizado", "volta ao normal",
];

const TERMOS_LOCAIS = ["manaus", "amazonas", "amazonense"];

/* Trocado pelo build a cada publicação: entra na chave do cache, então versão
   nova do código nunca responde com a lista guardada pela versão anterior. */
const VERSAO = "__VERSAO__";

const LIMITE = 12;
const MINUTOS_DE_CACHE = 30;
const TEMPO_LIMITE_MS = 8000;
const DIAS_MAXIMOS = 30; /* notícia velha não entra: ele cobrou uma de 95 dias */

/* ------------------------------------------------------------ utilidades */

function semCdata(texto) {
  return (texto || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
}

function semEntidades(texto) {
  return (texto || "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, function (_, codigo) {
      return String.fromCharCode(Number(codigo));
    })
    .replace(/&#x([0-9a-fA-F]+);/g, function (_, codigo) {
      return String.fromCharCode(parseInt(codigo, 16));
    })
    .replace(/&amp;/g, "&");
}

function limpar(texto) {
  return semEntidades(semCdata(texto || "").replace(/<[^>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function pegar(bloco, etiqueta) {
  const achado = bloco.match(new RegExp("<" + etiqueta + "[^>]*>([\\s\\S]*?)</" + etiqueta + ">", "i"));
  return achado ? achado[1] : "";
}

function pegarAtributo(bloco, etiqueta, atributo) {
  const achado = bloco.match(new RegExp("<" + etiqueta + "[^>]*\\s" + atributo + '="([^"]+)"', "i"));
  return achado ? achado[1] : "";
}

function urlSegura(valor) {
  if (!valor) return "";
  try {
    const url = new URL(valor);
    return url.protocol === "https:" ? url.href : "";
  } catch (erro) {
    return "";
  }
}

function temAlgum(alvo, termos) {
  return termos.some(function (termo) {
    return alvo.includes(termo);
  });
}

function imagemDoItem(bloco) {
  const candidatos = [
    pegarAtributo(bloco, "media:content", "url"),
    pegarAtributo(bloco, "media:thumbnail", "url"),
    pegarAtributo(bloco, "enclosure", "url"),
  ];
  const corpo = semCdata(pegar(bloco, "description")) + semCdata(pegar(bloco, "content:encoded"));
  const naDescricao = corpo.match(/<img[^>]+src="([^"]+)"/i);
  if (naDescricao) candidatos.push(naDescricao[1]);
  for (const candidato of candidatos) {
    const limpa = urlSegura(semEntidades(candidato));
    if (limpa) return limpa;
  }
  return "";
}

async function buscarXml(endereco) {
  const controle = new AbortController();
  const relogio = setTimeout(function () {
    controle.abort();
  }, TEMPO_LIMITE_MS);
  try {
    const resposta = await fetch(endereco, {
      signal: controle.signal,
      headers: {
        /* identificação genérica: nada do escritório vai numa chamada externa */
        "User-Agent": "Mozilla/5.0 (compatible; RSSReader/1.0)",
        Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      },
      cf: { cacheTtl: MINUTOS_DE_CACHE * 60, cacheEverything: true },
    });
    if (!resposta.ok) return "";
    return await resposta.text();
  } catch (erro) {
    return "";
  } finally {
    clearTimeout(relogio);
  }
}

function itensDoXml(xml) {
  return xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
}

function quandoSaiu(bloco) {
  const data = limpar(pegar(bloco, "pubDate")) || limpar(pegar(bloco, "updated")) || limpar(pegar(bloco, "dc:date"));
  const quando = data ? new Date(data) : null;
  return quando && !isNaN(quando.getTime()) ? quando.toISOString() : null;
}

/* ------------------------------------------------- busca no Google Notícias */

async function lerBusca(busca) {
  const endereco =
    "https://www.bing.com/news/search?q=" +
    encodeURIComponent(busca.termos) +
    "&format=RSS&setmkt=pt-BR&cc=BR&sortbydate=1";
  const xml = await buscarXml(endereco);
  if (!xml) return [];
  return itensDoXml(xml)
    .slice(0, 20)
    .map(function (bloco) {
      /* O link do Bing embrulha o endereço do veículo no parâmetro "url". */
      const bruto = limpar(pegar(bloco, "link"));
      let destino = bruto;
      try {
        const achado = new URL(bruto).searchParams.get("url");
        if (achado) destino = achado;
      } catch (erro) {
        /* fica o link como veio */
      }

      /* A miniatura vem em http. Sem pedir tamanho: quando se pede largura e
         altura, o buscador devolve a foto com faixa branca em volta. O corte
         fica por conta do CSS. */
      const imagem = limpar(pegar(bloco, "News:Image")).replace(/^http:/, "https:");

      return {
        titulo: limpar(pegar(bloco, "title")),
        exigir: busca.exigir,
        url: urlSegura(destino),
        resumo: limpar(pegar(bloco, "description")).slice(0, 400),
        imagem: imagem,
        fonte: limpar(pegar(bloco, "News:Source")) || "",
        categoria: busca.categoria,
        peso: busca.peso,
        local: !!busca.local,
        publicadaEm: quandoSaiu(bloco),
      };
    })
    .map(function (item) {
      if (!item.fonte && item.url) {
        try {
          item.fonte = new URL(item.url).hostname.replace(/^www\./, "");
        } catch (erro) {
          item.fonte = "Imprensa";
        }
      }
      return item;
    });
}

/* ------------------------------------------------------ feeds de veículos */

function classificar(texto) {
  const alvo = " " + texto.toLowerCase() + " ";
  if (temAlgum(alvo, BLOQUEIOS)) return null;
  for (const assunto of ASSUNTOS) {
    if (temAlgum(alvo, assunto.fortes)) return assunto;
  }
  return null;
}

async function lerFeed(feed) {
  const xml = await buscarXml(feed.url);
  if (!xml) return [];
  const saida = [];
  for (const bloco of itensDoXml(xml).slice(0, 50)) {
    const titulo = limpar(pegar(bloco, "title"));
    const resumo = limpar(pegar(bloco, "description")).slice(0, 400);
    const assunto = classificar(titulo + " " + resumo);
    if (!assunto) continue;
    /* Release de concessionária fala do tema sem ser notícia de direito. */
    if (assunto.exigirTambem && !temAlgum(" " + (titulo + " " + resumo).toLowerCase() + " ", assunto.exigirTambem)) continue;
    saida.push({
      titulo: titulo,
      url: urlSegura(limpar(pegar(bloco, "link")) || pegarAtributo(bloco, "link", "href")),
      resumo: resumo,
      imagem: imagemDoItem(bloco),
      fonte: feed.nome,
      categoria: assunto.categoria,
      peso: assunto.peso - 1 /* a busca dirigida tem prioridade sobre o feed */,
      local: feed.local,
      publicadaEm: quandoSaiu(bloco),
    });
  }
  return saida;
}

/* ------------------------------------------------------------- imagem */

/* Feed sem imagem é comum. Abrimos a página da notícia e lemos a imagem que o
   próprio site publica para compartilhamento (og:image) — a mesma que apareceria
   ao mandar o link no WhatsApp. */
async function completarImagem(noticia) {
  if (noticia.imagem) return;
  const controle = new AbortController();
  const relogio = setTimeout(function () {
    controle.abort();
  }, 5000);
  try {
    const pagina = await fetch(noticia.url, {
      signal: controle.signal,
      headers: {
        /* a página da notícia só entrega og:image para quem se apresenta como
           navegador; com User-Agent de leitor de RSS vem sem imagem */
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "pt-BR,pt;q=0.9",
      },
      cf: { cacheTtl: MINUTOS_DE_CACHE * 60, cacheEverything: true },
    });
    if (!pagina.ok) return;
    /* Não dá para ler só o começo: no Google Notícias a tag og:image aparece
       lá no fim da página, depois de 600 kB de HTML. */
    const inicio = (await pagina.text()).slice(0, 1500000);
    const achado =
      inicio.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) ||
      inicio.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i) ||
      inicio.match(/<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i);
    if (!achado) return;
    let imagem = urlSegura(semEntidades(achado[1]));
    noticia.imagem = imagem;
  } catch (erro) {
    /* sem imagem mesmo: o card usa a arte da marca */
  } finally {
    clearTimeout(relogio);
  }
}

/* --------------------------------------------------------------- rota */

export async function onRequestGet(contexto) {
  const endereco = new URL(contexto.request.url);
  const cache = caches.default;
  const chave = new Request(endereco.origin + "/api/noticias?v=" + VERSAO, { method: "GET" });

  if (endereco.searchParams.get("recarregar") !== "1") {
    const guardada = await cache.match(chave);
    if (guardada) return guardada;
  }

  const listas = await Promise.all([].concat(BUSCAS.map(lerBusca), FEEDS.map(lerFeed)));
  const agora = Date.now();
  const vistos = new Set();
  const escolhidas = [];

  for (const lista of listas) {
    for (const item of lista) {
      if (!item.titulo || !item.url) continue;
      const titulo = " " + item.titulo.toLowerCase() + " ";
      if (temAlgum(titulo, BLOQUEIOS)) continue;
      /* O Google casa a busca de forma frouxa e devolve release de empresa
         junto com decisão judicial. O título precisa trazer o termo do assunto
         para a notícia entrar. */
      if (item.exigir && !item.exigir.every(function (grupo) { return temAlgum(titulo, grupo); })) continue;

      const chaveItem = item.url.replace(/[?#].*$/, "").toLowerCase();
      /* O mesmo fato sai em vários veículos com títulos parecidos (três
         matérias do mesmo apagão, por exemplo). A assinatura são as cinco
         maiores palavras do título, em ordem. */
      const assinatura = item.titulo
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9 ]/g, " ")
        .split(/\s+/)
        .filter(function (palavra) {
          return palavra.length > 4;
        })
        .sort()
        .slice(0, 5)
        .join("-");
      if (vistos.has(chaveItem) || (assinatura && vistos.has(assinatura))) continue;

      /* Sem data não dá para saber se é velha: fica de fora. */
      if (!item.publicadaEm) continue;
      const dias = (agora - new Date(item.publicadaEm).getTime()) / 86400000;
      if (dias > DIAS_MAXIMOS) continue;

      vistos.add(chaveItem);
      if (assinatura) vistos.add(assinatura);

      const ehLocal = item.local || temAlgum(titulo, TERMOS_LOCAIS);
      item.nota = item.peso + (ehLocal ? 3 : 0) + Math.max(0, 30 - dias) / 10;
      escolhidas.push(item);
    }
  }

  escolhidas.sort(function (a, b) {
    if (b.nota !== a.nota) return b.nota - a.nota;
    return new Date(b.publicadaEm || 0) - new Date(a.publicadaEm || 0);
  });

  /* Teto por assunto: sem isso um tema com muita notícia no dia ocupa o
     carrossel inteiro e some com o direito bancário, que é o foco. */
  const TETO = {
    "Direito bancário": 7,
    "Energia elétrica": 2,
    "Serviços essenciais": 2,
    "Direito do consumidor": 1,
  };
  const porCategoria = {};
  const noticias = escolhidas
    .filter(function (item) {
      porCategoria[item.categoria] = (porCategoria[item.categoria] || 0) + 1;
      return porCategoria[item.categoria] <= (TETO[item.categoria] || 2);
    })
    .slice(0, LIMITE);
  await Promise.all(noticias.map(completarImagem));

  const resposta = new Response(
    JSON.stringify({
      noticias: noticias.map(function (item) {
        return {
          id: item.url.replace(/[?#].*$/, "").toLowerCase(),
          titulo: item.titulo.length > 120 ? item.titulo.slice(0, 117) + "…" : item.titulo,
          resumo: item.resumo && item.resumo.length > 260 ? item.resumo.slice(0, 257) + "…" : item.resumo || "",
          categoria: item.categoria,
          imagem: item.imagem,
          url: item.url,
          fonte: item.fonte,
          publicadaEm: item.publicadaEm,
        };
      }),
      atualizadoEm: new Date().toISOString(),
    }),
    {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "public, max-age=" + MINUTOS_DE_CACHE * 60,
      },
    }
  );

  /* Só guarda quando deu resultado: feed fora do ar não congela a página. */
  if (noticias.length) contexto.waitUntil(cache.put(chave, resposta.clone()));
  return resposta;
}
