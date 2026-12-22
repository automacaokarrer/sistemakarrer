/* GET /api/noticias — notícias de direito do consumidor, com peso para Manaus
   e o Amazonas, lidas de feeds públicos e devolvidas já filtradas e ordenadas.

   Roda como Cloudflare Pages Function no próprio projeto da página: mesma
   origem do site, sem CORS e sem liberar connect-src para fora.

   Nunca inventa notícia: o que não vier do feed não aparece. Mostramos título,
   fonte, data e link para a matéria original — a leitura é no site da fonte.
   `?recarregar=1` pula o cache, para conferir a lista na hora. */

const FONTES = [
  { nome: "g1 Amazonas", url: "https://g1.globo.com/rss/g1/am/amazonas/", local: true },
  { nome: "A Crítica", url: "https://www.acritica.com/rss", local: true },
  { nome: "D24AM", url: "https://d24am.com/feed/", local: true },
  { nome: "Em Tempo", url: "https://emtempo.com.br/feed/", local: true },
  { nome: "Amazonas Atual", url: "https://amazonasatual.com.br/feed/", local: true },
  { nome: "Portal Amazônia", url: "https://portalamazonia.com/feed/", local: true },
  { nome: "Consultor Jurídico", url: "https://www.conjur.com.br/rss.xml", local: false },
  { nome: "JOTA", url: "https://www.jota.info/feed", local: false },
  { nome: "Idec", url: "https://idec.org.br/rss.xml", local: false },
  { nome: "Consumidor Moderno", url: "https://consumidormoderno.com.br/feed/", local: false },
  { nome: "Agência Brasil", url: "https://agenciabrasil.ebc.com.br/rss/economia/feed.xml", local: false },
  { nome: "Agência Brasil", url: "https://agenciabrasil.ebc.com.br/rss/justica/feed.xml", local: false },
  { nome: "Agência Senado", url: "https://www12.senado.leg.br/noticias/rss", local: false },
  { nome: "Agência Brasil", url: "https://agenciabrasil.ebc.com.br/rss/geral/feed.xml", local: false },
];

/* Pontuação do assunto:
   - `especificos`: termo que sozinho já diz do que a matéria trata (10 pontos);
   - `combinacoes`: um termo de cada lado valendo quase o mesmo (9 pontos);
   - `genericos`: palavra ampla demais para decidir sozinha (4 pontos);
   - `apoio`: soma 2 quando acompanha qualquer um dos acima.
   Com o bônus de Manaus (+5) e o de recência, a nota mínima para entrar é 11.
   Na prática: assunto específico entra venha de onde vier; matéria que só diz
   "consumidor" em termos gerais só entra se for daqui. */
const ASSUNTOS = [
  {
    categoria: "Direito bancário",
    especificos: [
      "seguro prestamista", "venda casada", "consignado", "juros abusivos", "tarifa bancária",
      "tarifas bancárias", "cobrança indevida", "cobranças indevidas", "desconto indevido",
      "descontos indevidos", "superendivida", "fraude bancária", "golpe do empréstimo",
      "empréstimo não autorizado", "nome negativado", "negativação indevida", "crédito consignado",
      "empréstimo fraudulento", "revisão de contrato",
    ],
    combinacoes: [
      [
        ["banco", "financeira", "empréstimo", "consignado", "cartão de crédito", "seguro"],
        ["abusiv", "indevid", "fraude", "golpe", "indenizaç", "procon", "justiça", "stj", "consumidor"],
      ],
    ],
    genericos: [],
    apoio: ["banco", "bancár", "financeira", "empréstimo", "inss", "aposentad", "benefício"],
  },
  {
    categoria: "Energia elétrica",
    especificos: [
      "apagão", "falta de energia", "corte de energia", "conta de luz", "tarifa de energia",
      "amazonas energia", "fatura de energia", "religação de energia", "bandeira tarifária",
    ],
    combinacoes: [
      [
        ["energia elétrica", "aneel", "distribuidora de energia"],
        ["consumidor", "tarifa", "cobrança", "indenizaç", "prejuízo", "justiça"],
      ],
    ],
    genericos: [],
    apoio: ["energia elétrica", "aneel", "consumidor", "manaus"],
  },
  {
    categoria: "Serviços essenciais",
    especificos: [
      "hidrômetro", "conta de água", "falta de água", "corte de água", "águas de manaus",
      "abastecimento de água", "tarifa de água",
    ],
    combinacoes: [
      [
        ["saneamento", "água tratada", "esgoto"],
        ["consumidor", "tarifa", "cobrança", "justiça", "procon"],
      ],
    ],
    genericos: [],
    apoio: ["consumidor", "manaus", "cobrança"],
  },
  {
    categoria: "Direito do consumidor",
    especificos: [
      "direito do consumidor", "direitos do consumidor", "código de defesa do consumidor",
      "procon", "propaganda enganosa", "produto com defeito", "recall", "dano moral",
      "cláusula abusiva", "cláusulas abusivas", "prática abusiva", "práticas abusivas",
      "relação de consumo", "ações de consumo", "defesa do consumidor", "senacon",
      "golpe do falso advogado", "estelionato",
    ],
    combinacoes: [
      [
        ["stj", "tribunal", "justiça", "liminar", "sentença", "juiz"],
        ["consumidor", "indenizaç", "cobrança indevida", "contrato de consumo"],
      ],
      [
        ["golpe", "fraude"],
        ["consumidor", "banco", "cliente", "vítima"],
      ],
    ],
    genericos: ["consumidor", "consumidores"],
    apoio: ["stj", "justiça", "procon", "contrato", "cobrança"],
  },
];

/* Conteúdo pago, revista de negócios e indicador econômico não são orientação
   ao consumidor, mesmo usando a palavra. */
const BLOQUEIOS = [
  "top of mind", "patrocinad", "publieditorial", "sorteio", "concurso cultural", "horóscopo",
  "confiança do consumidor", "intenção de consumo", "índice de confiança", "inflação",
  "marketing", "branding", "experiência do cliente", "varejo", "black friday", "genz",
  "geração z", "tendências", "ia generativa", "case de sucesso", "data center",
];

const TERMOS_LOCAIS = ["manaus", "amazonas", "amazonense", "/am/"];

const LIMITE = 9;
const NOTA_MINIMA = 10;
const MINUTOS_DE_CACHE = 30;
const TEMPO_LIMITE_MS = 8000;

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

function temAlgum(alvo, termos) {
  return termos.some(function (termo) {
    return alvo.includes(termo);
  });
}

function classificar(texto) {
  const alvo = " " + texto.toLowerCase() + " ";
  if (temAlgum(alvo, BLOQUEIOS)) return { categoria: null, pontos: 0 };

  let melhor = null;
  let pontos = 0;

  for (const assunto of ASSUNTOS) {
    let nota = 0;
    if (temAlgum(alvo, assunto.especificos)) {
      nota = 10;
    } else if (
      assunto.combinacoes.some(function (par) {
        return temAlgum(alvo, par[0]) && temAlgum(alvo, par[1]);
      })
    ) {
      nota = 9;
    } else if (temAlgum(alvo, assunto.genericos) && temAlgum(alvo, assunto.apoio)) {
      /* "consumidor" sozinho não diz nada: só conta com um termo de apoio junto */
      nota = 4;
    }
    if (!nota) continue;
    if (temAlgum(alvo, assunto.apoio)) nota += 2;
    if (nota > pontos) {
      pontos = nota;
      melhor = assunto.categoria;
    }
  }

  return { categoria: melhor, pontos: pontos };
}

function ehLocal(texto, fonteLocal) {
  if (fonteLocal) return true;
  return temAlgum(" " + texto.toLowerCase() + " ", TERMOS_LOCAIS);
}

async function lerFeed(fonte) {
  const controle = new AbortController();
  const relogio = setTimeout(function () {
    controle.abort();
  }, TEMPO_LIMITE_MS);
  try {
    const resposta = await fetch(fonte.url, {
      signal: controle.signal,
      headers: {
        /* identificação genérica: nada do escritório vai numa chamada externa */
        "User-Agent": "Mozilla/5.0 (compatible; RSSReader/1.0)",
        Accept: "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
      },
      cf: { cacheTtl: MINUTOS_DE_CACHE * 60, cacheEverything: true },
    });
    if (!resposta.ok) return [];
    const xml = await resposta.text();
    const blocos = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
    return blocos.slice(0, 60).map(function (bloco) {
      const data = limpar(pegar(bloco, "pubDate")) || limpar(pegar(bloco, "updated")) || limpar(pegar(bloco, "dc:date"));
      const quando = data ? new Date(data) : null;
      return {
        titulo: limpar(pegar(bloco, "title")),
        url: urlSegura(limpar(pegar(bloco, "link")) || pegarAtributo(bloco, "link", "href")),
        resumo: limpar(pegar(bloco, "description")).slice(0, 400),
        imagem: imagemDoItem(bloco),
        fonte: fonte.nome,
        fonteLocal: fonte.local,
        publicadaEm: quando && !isNaN(quando.getTime()) ? quando.toISOString() : null,
      };
    });
  } catch (erro) {
    return [];
  } finally {
    clearTimeout(relogio);
  }
}

export async function onRequestGet(contexto) {
  const endereco = new URL(contexto.request.url);
  const cache = caches.default;
  const chave = new Request(endereco.origin + "/api/noticias", { method: "GET" });
  const pularCache = endereco.searchParams.get("recarregar") === "1";

  if (!pularCache) {
    const guardada = await cache.match(chave);
    if (guardada) return guardada;
  }

  const listas = await Promise.all(FONTES.map(lerFeed));
  const agora = Date.now();
  const vistos = new Set();
  const escolhidas = [];

  for (const lista of listas) {
    for (const item of lista) {
      if (!item.titulo || !item.url) continue;

      /* O termo tem que estar no título ou no resumo: endereço de matéria não
         diz do que ela trata — slug com "agua" já trouxe notícia fora do tema. */
      const texto = item.titulo + " " + item.resumo;
      const classe = classificar(texto);
      if (!classe.categoria) continue;

      const chaveItem = item.url.replace(/[?#].*$/, "").toLowerCase();
      const tituloChave = item.titulo.toLowerCase().slice(0, 60);
      if (vistos.has(chaveItem) || vistos.has(tituloChave)) continue;

      const dias = item.publicadaEm ? (agora - new Date(item.publicadaEm).getTime()) / 86400000 : 30;
      if (dias > 45) continue;

      let nota = classe.pontos;
      if (ehLocal(texto + " " + item.url, item.fonteLocal)) nota += 5;
      nota += Math.max(0, 8 - dias) / 2;
      if (nota < NOTA_MINIMA) continue;

      vistos.add(chaveItem);
      vistos.add(tituloChave);

      escolhidas.push({
        id: chaveItem,
        titulo: item.titulo.length > 120 ? item.titulo.slice(0, 117) + "…" : item.titulo,
        categoria: classe.categoria,
        imagem: item.imagem,
        url: item.url,
        fonte: item.fonte,
        publicadaEm: item.publicadaEm,
        nota: nota,
      });
    }
  }

  escolhidas.sort(function (a, b) {
    if (b.nota !== a.nota) return b.nota - a.nota;
    return new Date(b.publicadaEm || 0) - new Date(a.publicadaEm || 0);
  });

  const noticias = escolhidas.slice(0, LIMITE).map(function (item) {
    delete item.nota;
    return item;
  });

  const resposta = new Response(JSON.stringify({ noticias: noticias, atualizadoEm: new Date().toISOString() }), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=" + MINUTOS_DE_CACHE * 60,
    },
  });

  /* Só guarda quando deu resultado: feed fora do ar não congela a página. */
  if (noticias.length) contexto.waitUntil(cache.put(chave, resposta.clone()));
  return resposta;
}
