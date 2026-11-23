import { HttpError } from "./http";

/**
 * Proxy de tiles do OpenStreetMap para a prévia de localização no chat.
 * O navegador só fala com o próprio CRM (img-src 'self'); o servidor busca o tile (apenas z/x/y, sem dados do usuário).
 * Uso leve e com cache, conforme a política de tiles do OSM.
 */
export async function getMapTile(zoom: number, x: number, y: number): Promise<Response> {
  if (!Number.isInteger(zoom) || zoom < 3 || zoom > 18) throw new HttpError("Zoom inválido.", 422);
  const max = 2 ** zoom;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= max || y >= max) throw new HttpError("Tile inválido.", 422);
  const upstream = await fetch("https://tile.openstreetmap.org/" + zoom + "/" + x + "/" + y + ".png", {
    headers: { "User-Agent": "KarrerAtendimento/1.0 (previa de localizacao no chat)" },
    cf: { cacheEverything: true, cacheTtl: 604800 },
  } as RequestInit);
  if (!upstream.ok) throw new HttpError("Mapa indisponível no momento.", 502);
  const type = upstream.headers.get("content-type") ?? "";
  if (!type.startsWith("image/png")) throw new HttpError("Mapa indisponível no momento.", 502);
  return new Response(upstream.body, {
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "private, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
