/* Monta as páginas públicas do Direito em Alerta para publicação.
   Cada página vira uma pasta própria em dist-paginas/, com os arquivos de
   direito-em-alerta/comum/ copiados para dentro — assim os dois projetos do
   Cloudflare Pages são independentes sem que o código fique duplicado na mão.

   Uso:  node scripts/paginas-build.mjs           (monta as duas)
         node scripts/paginas-build.mjs consumidor (monta só uma)
*/

import { cp, mkdir, rm, readdir, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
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
  const kb = Math.round((await tamanhoDaPasta(pastaDestino)) / 1024);
  console.log(`✓ ${pagina}: dist-paginas/${pagina} (${kb} kB)`);
}

console.log("\nPublicar (só com aprovação do responsável):");
console.log("  npx wrangler pages deploy dist-paginas/consumidor --project-name karrer-consumidor");
console.log("  npx wrangler pages deploy dist-paginas/links --project-name karrer-links");
