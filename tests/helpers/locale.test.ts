import { resolveLocale } from "../../src/helpers/locale.js";

describe("resolveLocale", () => {
  it("normalizes utf8 and UTF-8 locales in settings, LC_MESSAGES and LANG priority order", () => {
    expect(resolveLocale("pt_BR", "en_US.utf8", "en_US.utf8")).toBe("pt-BR");
    expect(resolveLocale("", "pt_BR.utf8", "en_US.utf8")).toBe("pt-BR");
    expect(resolveLocale("", null, "pt_BR.utf8")).toBe("pt-BR");
    expect(resolveLocale("", "en_US.UTF-8", null)).toBe("en-US");
  });

  it("normalizes POSIX C and POSIX locales to en", () => {
    expect(resolveLocale("", "C.UTF-8", "pt_BR.UTF-8")).toBe("en");
    expect(resolveLocale("", "C", "pt_BR.UTF-8")).toBe("en");
    expect(resolveLocale("", "POSIX", "pt_BR.UTF-8")).toBe("en");
    expect(resolveLocale("", null, "C.UTF-8")).toBe("en");
    expect(resolveLocale("", null, "c@euro")).toBe("en");
  });

  it("strips encoding and @modifier suffixes and ignores whitespace-only entries", () => {
    expect(resolveLocale("  ", "de_DE.UTF-8@euro", "en_US.UTF-8")).toBe("de-DE");
    expect(resolveLocale("", "   ", "sr_RS@latin")).toBe("sr-RS");
    expect(resolveLocale("pt_BR", "C", "C")).toBe("pt-BR");
    expect(resolveLocale("", null, null)).toBe("en");
  });
});
