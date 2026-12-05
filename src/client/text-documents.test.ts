import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { readTextDocument, splitTextPages } from "./text-documents";

describe("documentos de texto", () => {
  it("divide em páginas sem partir linhas", () => {
    const pages = splitTextPages(["aaaa", "bbbb", "cccc"].join("\n"), 10);
    expect(pages).toEqual(["aaaa\nbbbb", "cccc"]);
  });

  it("lê txt em UTF-8 e em Windows-1252", async () => {
    expect((await readTextDocument(new TextEncoder().encode("Conversa: ação").buffer as ArrayBuffer, "txt"))[0]).toBe("Conversa: ação");
    expect((await readTextDocument(new Uint8Array([97, 231, 227, 111]).buffer, "txt"))[0]).toBe("ação");
  });

  it("extrai parágrafos, quebras e acentos de um Word", async () => {
    const zip = new JSZip();
    zip.file("word/document.xml", "<w:document><w:body><w:p><w:r><w:t>Contestação &amp; defesa</w:t></w:r></w:p><w:p><w:r><w:t xml:space=\"preserve\">Linha </w:t><w:br/><w:t>dois</w:t></w:r></w:p></w:body></w:document>");
    const bytes = await zip.generateAsync({ type: "arraybuffer" });
    expect((await readTextDocument(bytes, "docx"))[0]).toBe("Contestação & defesa\nLinha \ndois");
    await expect(readTextDocument(new Uint8Array([1, 2, 3]).buffer, "docx")).rejects.toThrow(/válido/);
  });
});
