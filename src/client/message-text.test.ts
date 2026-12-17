import { describe, expect, it } from "vitest";
import { splitMessageUrls } from "./MessageText";

describe("links nas mensagens", () => {
  it("separa URLs http/https e preserva a pontuação final fora do href", () => {
    expect(splitMessageUrls("Acesse https://example.com/guia.\nDepois, http://intranet.test/docs!"))
      .toEqual([
        { text: "Acesse " },
        { text: "https://example.com/guia", url: "https://example.com/guia" },
        { text: "." },
        { text: "\nDepois, " },
        { text: "http://intranet.test/docs", url: "http://intranet.test/docs" },
        { text: "!" },
      ]);
  });

  it("mantém mensagens sem URL como texto único", () => {
    expect(splitMessageUrls("Mensagem sem link")).toEqual([{ text: "Mensagem sem link" }]);
  });
});
