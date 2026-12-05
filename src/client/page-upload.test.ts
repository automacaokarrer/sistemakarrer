import { describe, expect, it } from "vitest";
import { sendPages } from "./page-upload";

describe("envio de páginas em paralelo", () => {
  it("nunca passa do limite, envia todas e relata só as que falharam, em ordem", async () => {
    let active = 0, peak = 0;
    const sent: number[] = [], progress: number[] = [];
    const failed = await sendPages(11, async (page) => { if (page === 9) throw new Error("não abriu"); return page; }, async (page) => {
      active += 1; peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, page % 3));
      active -= 1;
      if (page === 4) throw new Error("falha ao gravar");
      sent.push(page);
    }, (done) => progress.push(done), 4);
    expect(peak).toBe(4);
    expect(sent.sort((a, b) => a - b)).toEqual([1, 2, 3, 5, 6, 7, 8, 10, 11]);
    expect(failed).toEqual([{ page: 4, reason: "falha ao gravar" }, { page: 9, reason: "não abriu" }]);
    expect(progress.at(-1)).toBe(11);
  });
});
