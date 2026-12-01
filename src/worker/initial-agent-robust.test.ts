import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { cleanPageText, createInitialCase, getInitialCaseData, uploadInitialFile, uploadInitialPage } from "./initial-agent";
import type { AppEnv, SessionUser } from "./types";

function setup(failPut = false) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(join(process.cwd(), "migrations")).filter((name) => name.endsWith(".sql")).sort()) sqlite.exec(readFileSync(join(process.cwd(), "migrations", file), "utf8"));
  sqlite.exec("PRAGMA foreign_keys = OFF");
  const wrap = (sql: string, values: unknown[]) => ({
    first: async () => sqlite.prepare(sql).get(...values as []) ?? null,
    all: async () => ({ results: sqlite.prepare(sql).all(...values as []) }),
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...values as []).changes) } }),
  });
  const objects = new Map<string, ArrayBuffer>();
  const MEDIA = {
    put: async (key: string, body: ArrayBuffer | ReadableStream | null) => { if (failPut) throw new Error("R2 indisponível (teste)"); objects.set(key, body instanceof ArrayBuffer ? body : await new Response(body).arrayBuffer()); },
    get: async () => null, list: async () => ({ objects: [] }), delete: async () => undefined,
  };
  const env = { DB: { prepare: (sql: string) => ({ ...wrap(sql, []), bind: (...values: unknown[]) => wrap(sql, values) }) }, MEDIA } as unknown as AppEnv;
  sqlite.prepare("INSERT INTO users (id, name, email, password_hash, password_salt) VALUES ('u1', 'Ana', 'ana@k.test', 'h', 's')").run();
  return { sqlite, env, objects, user: { id: "u1", name: "Ana", role: "admin" } as SessionUser };
}

const jsonRequest = (body: unknown) => new Request("https://crm.test/api/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const fileRequest = (size = 4) => new Request("https://crm.test/x", { method: "POST", headers: { "Content-Type": "application/pdf", "Content-Length": String(size) }, body: new Uint8Array(size) });
const ID = "3f2b8c1e-7a4d-4e6b-9c10-5d2a8b7e4f01";

describe("agente de inicial: envio robusto", () => {
  it("limpa caracteres de controle e substitutos soltos do texto da página", () => {
    expect(cleanPageText("abc\u0000def\u0001 ghi\ud800 jkl\udc00 ok\n\tfim")).toBe("abc def  ghi jkl ok\n\tfim");
    expect(cleanPageText("emoji 😀 mantido")).toBe("emoji 😀 mantido");
    expect(cleanPageText("x".repeat(50_000)).length).toBe(40_000);
  });

  it("repetir o envio do mesmo arquivo (mesmo id) atualiza, não duplica", async () => {
    const ctx = setup();
    const created = await (await createInitialCase(jsonRequest({ title: "Maria" }), ctx.env, ctx.user)).json() as { id: string };
    const first = await (await uploadInitialFile(fileRequest(4), ctx.env, ctx.user, created.id, new URL(`https://crm.test/x?filename=a.pdf&pages=3&id=${ID}`))).json() as { id: string };
    expect(first.id).toBe(ID);
    const again = await (await uploadInitialFile(fileRequest(6), ctx.env, ctx.user, created.id, new URL(`https://crm.test/x?filename=a.pdf&pages=3&id=${ID}`))).json() as { id: string };
    expect(again.id).toBe(ID);
    expect(ctx.sqlite.prepare("SELECT COUNT(*) AS n, MAX(size) AS size FROM initial_case_files").get()).toEqual({ n: 1, size: 6 });
    // a página também pode ser repetida
    for (let tries = 0; tries < 2; tries += 1) {
      const form = new FormData(); form.set("text", "t"); form.set("image", new Blob([new Uint8Array([255, 216])], { type: "image/jpeg" }), "p.jpg");
      await uploadInitialPage(new Request("https://crm.test/x", { method: "POST", body: form }), ctx.env, created.id, ID, 1);
    }
    expect((await getInitialCaseData(ctx.env, created.id)).files[0].readPages).toBe(1);
    // id de outro caso é recusado
    const other = await (await createInitialCase(jsonRequest({ title: "Outro" }), ctx.env, ctx.user)).json() as { id: string };
    await expect(uploadInitialFile(fileRequest(), ctx.env, ctx.user, other.id, new URL(`https://crm.test/x?filename=a.pdf&id=${ID}`))).rejects.toThrow(/outro caso/);
    // id inválido é ignorado (gera um novo)
    const generated = await (await uploadInitialFile(fileRequest(), ctx.env, ctx.user, other.id, new URL("https://crm.test/x?filename=b.pdf&id=nao-e-uuid"))).json() as { id: string };
    expect(generated.id).not.toBe("nao-e-uuid");
  });

  it("falha do R2/D1 vira mensagem com o motivo (não mais só 'Erro interno')", async () => {
    const ctx = setup(true);
    const created = await (await createInitialCase(jsonRequest({ title: "Maria" }), ctx.env, ctx.user)).json() as { id: string };
    await expect(uploadInitialFile(fileRequest(), ctx.env, ctx.user, created.id, new URL("https://crm.test/x?filename=a.pdf"))).rejects.toMatchObject({ status: 500, message: expect.stringContaining("R2 indisponível") });
  });
});
