/* Monta as páginas públicas do Direito em Alerta para publicação.
   Cada página vira uma pasta própria em dist-paginas/, com os arquivos de
   direito-em-alerta/comum/ copiados para dentro — assim os dois projetos do
   Cloudflare Pages são independentes sem que o código fique duplicado na mão.

   Uso:  node scripts/paginas-build.mjs           (monta as duas)
         node scripts/paginas-build.mjs consumidor (monta só uma)
*/

import { cp, mkdir, rm, readdir, stat, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const origem = path.join(raiz, "direito-em-alerta");
const destino = path.join(raiz, "dist-paginas");
const paginas = ["consumidor", "links"];

async function tamanhoDaPasta(pasta) {
  let total = 0;
  for (const item of await readdir(pasta, { withFileTypes: true })) {
    const caminho = path.join(pasta, item.name);
    total += item.isDirectory() ? await tamanhoDaPasta(caminho) : (await stat(caminho)).size;
  }
  return total;
}

/* O Cloudflare Pages serve CSS e JS com cache de 4 horas. Sem versão no
   endereço, quem já visitou continua com o arquivo antigo depois do deploy —
   a página nova com o CSS velho parece "não atualizada". Por isso cada
   referência local leva ?v= com o resumo do próprio conteúdo: muda o arquivo,
   muda o endereço, e o navegador busca de novo na hora. */
async function versionarReferencias(pastaDestino, relativo = "index.html") {
  const html = path.join(pastaDestino, relativo);
  if (!existsSync(html)) return 0;
  const pastaDoHtml = path.dirname(html);
  let texto = await readFile(html, "utf8");
  let trocadas = 0;

  const padrao = /(href|src)="([^"?:]+\.(?:css|js))"/g;
  const pedacos = [];
  let fim = 0;
  for (const achado of texto.matchAll(padrao)) {
    const [inteiro, atributo, caminho] = achado;
    const arquivo = path.resolve(pastaDoHtml, caminho);
    if (!existsSync(arquivo)) continue;
    const resumo = createHash("sha256").update(await readFile(arquivo)).digest("hex").slice(0, 8);
    pedacos.push(texto.slice(fim, achado.index), `${atributo}="${caminho}?v=${resumo}"`);
    fim = achado.index + inteiro.length;
    trocadas += 1;
  }
  pedacos.push(texto.slice(fim));
  texto = pedacos.join("");

  /* O CSS também pede o próprio arquivo de fontes. */
  const tokens = path.join(pastaDestino, "comum", "tokens.css");
  if (existsSync(tokens)) {
    const fontes = path.join(pastaDestino, "comum", "fontes", "fontes.css");
    if (existsSync(fontes)) {
      const resumo = createHash("sha256").update(await readFile(fontes)).digest("hex").slice(0, 8);
      const css = await readFile(tokens, "utf8");
      await writeFile(tokens, css.replace('@import url("fontes/fontes.css")', `@import url("fontes/fontes.css?v=${resumo}")`));
    }
  }

  await writeFile(html, texto);
  return trocadas;
}

const pedidas = process.argv.slice(2).filter((arg) => paginas.includes(arg));
const alvos = pedidas.length ? pedidas : paginas;

for (const pagina of alvos) {
  const pastaOrigem = path.join(origem, pagina);
  if (!existsSync(path.join(pastaOrigem, "index.html"))) {
    console.log(`· ${pagina}: ainda sem index.html, pulando`);
    continue;
  }
  const pastaDestino = path.join(destino, pagina);
  await rm(pastaDestino, { recursive: true, force: true });
  await mkdir(pastaDestino, { recursive: true });
  await cp(pastaOrigem, pastaDestino, { recursive: true });
  await cp(path.join(origem, "comum"), path.join(pastaDestino, "comum"), { recursive: true });
  /* As Pages Functions ficam em comum/functions e valem para as duas páginas:
     o Cloudflare Pages só enxerga functions/ na raiz da pasta publicada. */
  const funcoes = path.join(origem, "comum", "functions");
  if (existsSync(funcoes)) {
    await cp(funcoes, path.join(pastaDestino, "functions"), { recursive: true });
    await rm(path.join(pastaDestino, "comum", "functions"), { recursive: true, force: true });
  }
  /* A Function carrega a própria versão: o cache de notícias é por versão do
     código, então publicar já invalida o que estava guardado. */
  const funcao = path.join(pastaDestino, "functions", "api", "noticias.js");
  if (existsSync(funcao)) {
    const texto = await readFile(funcao, "utf8");
    const marca = createHash("sha256").update(texto.replace("__VERSAO__", "")).digest("hex").slice(0, 10);
    await writeFile(funcao, texto.replace("__VERSAO__", marca));
  }

  const versionadas =
    (await versionarReferencias(pastaDestino)) + (await versionarReferencias(pastaDestino, path.join("comum", "noticia.html")));
  const kb = Math.round((await tamanhoDaPasta(pastaDestino)) / 1024);
  console.log(`✓ ${pagina}: dist-paginas/${pagina} (${kb} kB, ${versionadas} arquivos versionados)`);
}

console.log("\nPublicar (só com aprovação do responsável):");
console.log("  npx wrangler pages deploy dist-paginas/consumidor --project-name karrer-consumidor");
console.log("  npx wrangler pages deploy dist-paginas/links --project-name karrer-links");
