import { describe, expect, it } from "vitest";
import { brazilianAmazonasHolidays, holidaysForYear, holidaysFromDate } from "./holidays";

describe("feriados nacionais e do Amazonas", () => {
  it("calcula a Páscoa e os feriados móveis corretamente para anos conhecidos", () => {
    expect(holidaysForYear(2026)).toEqual(expect.arrayContaining([
      "2026-02-16", // segunda-feira de Carnaval
      "2026-02-17", // terça-feira de Carnaval
      "2026-04-03", // sexta-feira santa (Páscoa em 2026-04-05)
      "2026-06-04", // Corpus Christi
    ]));
    expect(holidaysForYear(2027)).toEqual(expect.arrayContaining([
      "2027-02-08",
      "2027-02-09",
      "2027-03-26",
      "2027-05-27",
    ]));
  });

  it("inclui os feriados nacionais fixos e os do Amazonas", () => {
    const holidays = holidaysForYear(2026);
    expect(holidays).toEqual(expect.arrayContaining([
      "2026-01-01", "2026-04-21", "2026-05-01", "2026-09-07", "2026-10-12",
      "2026-11-02", "2026-11-15", "2026-11-20", "2026-12-25",
      "2026-09-05", "2026-12-08",
    ]));
  });

  it("cobre um intervalo de anos e deduplica", () => {
    const holidays = brazilianAmazonasHolidays(2026, 2027);
    expect(holidays.has("2026-01-01")).toBe(true);
    expect(holidays.has("2027-01-01")).toBe(true);
    expect(holidays.has("2025-01-01")).toBe(false);
  });

  it("holidaysFromDate cobre o ano da data e os dois seguintes", () => {
    const holidays = holidaysFromDate("2026-10-19");
    expect(holidays.has("2026-12-08")).toBe(true);
    expect(holidays.has("2027-01-01")).toBe(true);
    expect(holidays.has("2028-01-01")).toBe(true);
    expect(holidays.has("2029-01-01")).toBe(false);
  });
});
