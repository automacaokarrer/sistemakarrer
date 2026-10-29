import { describe, expect, it, vi } from "vitest";
import { buildFolderUploadPlan, chunkFilesBySize, uploadFolderEntries, type DroppedEntry } from "./drive-folder-upload";

function makeFile(name: string, size = 10): File {
  return new File([new Uint8Array(size)], name);
}

describe("buildFolderUploadPlan", () => {
  it("agrupa arquivos por pasta e lista as pastas da mais rasa para a mais funda", () => {
    const entries: DroppedEntry[] = [
      { relativePath: "ContratosABC/doc1.pdf", file: makeFile("doc1.pdf") },
      { relativePath: "ContratosABC/Assinados/doc2.pdf", file: makeFile("doc2.pdf") },
      { relativePath: "ContratosABC/Assinados/doc3.pdf", file: makeFile("doc3.pdf") },
      { relativePath: "solto.pdf", file: makeFile("solto.pdf") },
    ];
    const plan = buildFolderUploadPlan(entries);
    expect(plan.directories).toEqual(["ContratosABC", "ContratosABC/Assinados"]);
    expect(plan.filesByDirectory.get("ContratosABC")?.map((file) => file.name)).toEqual(["doc1.pdf"]);
    expect(plan.filesByDirectory.get("ContratosABC/Assinados")?.map((file) => file.name)).toEqual(["doc2.pdf", "doc3.pdf"]);
    expect(plan.filesByDirectory.get("")?.map((file) => file.name)).toEqual(["solto.pdf"]);
  });

  it("lida com múltiplas pastas de topo ao mesmo tempo", () => {
    const entries: DroppedEntry[] = [
      { relativePath: "Pasta1/a.pdf", file: makeFile("a.pdf") },
      { relativePath: "Pasta2/b.pdf", file: makeFile("b.pdf") },
    ];
    const plan = buildFolderUploadPlan(entries);
    expect(plan.directories.sort()).toEqual(["Pasta1", "Pasta2"]);
  });

  it("mantém uma pasta vazia no plano de criação", () => {
    const plan = buildFolderUploadPlan([{ relativePath: "PastaVazia" }]);
    expect(plan.directories).toEqual(["PastaVazia"]);
    expect(plan.filesByDirectory.size).toBe(0);
  });
});

describe("chunkFilesBySize", () => {
  it("divide em lotes de no máximo 10 arquivos", () => {
    const files = Array.from({ length: 25 }, (_, i) => makeFile(`f${i}.pdf`, 10));
    const chunks = chunkFilesBySize(files);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(10);
    expect(chunks[1]).toHaveLength(10);
    expect(chunks[2]).toHaveLength(5);
  });

  it("divide em lotes de no máximo 16 MB mesmo com poucos arquivos", () => {
    const files = [makeFile("big1.pdf", 9 * 1024 * 1024), makeFile("big2.pdf", 9 * 1024 * 1024)];
    const chunks = chunkFilesBySize(files);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toHaveLength(1);
    expect(chunks[1]).toHaveLength(1);
  });

  it("nunca deixa um arquivo sozinho maior que o limite travar o envio — ele vai em seu próprio lote", () => {
    const files = [makeFile("huge.pdf", 20 * 1024 * 1024)];
    const chunks = chunkFilesBySize(files);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toHaveLength(1);
  });
});

describe("uploadFolderEntries", () => {
  it("cria as pastas na ordem certa (pai antes do filho) e envia os arquivos para o parentId resolvido", async () => {
    const entries: DroppedEntry[] = [
      { relativePath: "ContratosABC/doc1.pdf", file: makeFile("doc1.pdf") },
      { relativePath: "ContratosABC/Assinados/doc2.pdf", file: makeFile("doc2.pdf") },
    ];
    const calls: Array<{ path: string; method: string; body: unknown }> = [];
    const api = vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (path === "/api/drive/folders") {
        const body = JSON.parse(String(init?.body)) as { name: string; parentId: string };
        calls.push({ path, method, body });
        return { file: { id: `folder-${body.name}` } };
      }
      calls.push({ path, method, body: init?.body });
      return { files: [] };
    });

    const result = await uploadFolderEntries(entries, "root-parent", "", api, () => undefined);

    expect(result.foldersCreated).toBe(2);
    expect(result.filesUploaded).toBe(2);
    expect(result.errors).toEqual([]);

    const folderCalls = calls.filter((call) => call.path === "/api/drive/folders");
    expect(folderCalls).toHaveLength(2);
    expect(folderCalls[0].body).toMatchObject({ name: "ContratosABC", parentId: "root-parent" });
    expect(folderCalls[1].body).toMatchObject({ name: "Assinados", parentId: "folder-ContratosABC" });

    const uploadCalls = calls.filter((call) => call.path.startsWith("/api/drive/files"));
    expect(uploadCalls).toHaveLength(2);
    expect(uploadCalls[0].path).toContain("parentId=folder-ContratosABC");
    expect(uploadCalls[1].path).toContain("parentId=folder-Assinados");
  });

  it("envia arquivos soltos (fora de qualquer pasta) direto para a pasta onde o usuário está", async () => {
    const entries: DroppedEntry[] = [{ relativePath: "solto.pdf", file: makeFile("solto.pdf") }];
    const api = vi.fn(async (_path: string, _init?: RequestInit) => ({ files: [] }));
    const result = await uploadFolderEntries(entries, "current-folder", "", api, () => undefined);
    expect(result.filesUploaded).toBe(1);
    expect(api.mock.calls[0][0]).toContain("parentId=current-folder");
  });

  it("continua o envio mesmo se uma pasta falhar, registrando o erro", async () => {
    const entries: DroppedEntry[] = [
      { relativePath: "PastaA/a.pdf", file: makeFile("a.pdf") },
      { relativePath: "PastaB/b.pdf", file: makeFile("b.pdf") },
    ];
    const api = vi.fn(async (path: string, init?: RequestInit) => {
      if (path === "/api/drive/folders") {
        const body = JSON.parse(String(init?.body)) as { name: string };
        if (body.name === "PastaA") throw new Error("Drive recusou o nome da pasta.");
        return { file: { id: `folder-${body.name}` } };
      }
      return { files: [] };
    });
    const result = await uploadFolderEntries(entries, "root-parent", "", api, () => undefined);
    expect(result.foldersCreated).toBe(1);
    expect(result.filesUploaded).toBe(1);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toContain("PastaA");
  });

  it("vincula os uploads ao contactId quando informado", async () => {
    const entries: DroppedEntry[] = [{ relativePath: "solto.pdf", file: makeFile("solto.pdf") }];
    const api = vi.fn(async (_path: string, _init?: RequestInit) => ({ files: [] }));
    await uploadFolderEntries(entries, "current-folder", "contact-123", api, () => undefined);
    expect(api.mock.calls[0][0]).toContain("contactId=contact-123");
  });
});
