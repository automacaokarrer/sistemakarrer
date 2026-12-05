import { describe, expect, it } from "vitest";
import { dayLabel, withinLoaded } from "./chat-timeline";

describe("linha do tempo do chat", () => {
  const events = [{ createdAt: "2026-10-30T12:00:00Z" }, { createdAt: "2026-12-02T12:00:00Z" }];
  it("só mostra aviso antigo quando as mensagens da época já vieram", () => {
    expect(withinLoaded(events, "2026-12-01T00:00:00Z", true)).toEqual([events[1]]);
    expect(withinLoaded(events, "2026-12-01T00:00:00Z", false)).toEqual(events);
    expect(withinLoaded(events, undefined, false)).toEqual(events);
  });
  it("nomeia o dia", () => {
    const now = new Date(2026, 11, 3, 15);
    expect(dayLabel(new Date(2026, 11, 3, 1).toISOString(), now)).toBe("Hoje");
    expect(dayLabel(new Date(2026, 11, 2, 23).toISOString(), now)).toBe("Ontem");
    expect(dayLabel(new Date(2026, 9, 30, 12).toISOString(), now)).toBe("30/10/2026");
  });
});
