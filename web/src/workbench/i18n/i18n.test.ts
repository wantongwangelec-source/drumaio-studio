import { expect, it } from "vitest";
import { DRUMMER_LANGUAGE_OPTIONS, ensureLocaleLoaded, languageTag, resolveUiLang, tPair, tr } from "./index";

it("retains the selected locale and loads native toolbar vocabulary", async () => {
  await Promise.all(DRUMMER_LANGUAGE_OPTIONS.map(({ code }) => ensureLocaleLoaded(code)));
  for (const { code } of DRUMMER_LANGUAGE_OPTIONS) {
    expect(resolveUiLang(code)).toBe(code === "zh-CN" ? "zh" : code);
    expect(tr(code, "play")).toBeTruthy();
    expect(tr(code, "save")).toBeTruthy();
  }
  expect(tr("fr", "save")).not.toBe(tr("en", "save"));
  expect(tPair("ja", "设置", "Settings")).not.toBe("Settings");
  expect(tPair("ar", "关闭", "Close")).toMatch(/[\u0600-\u06ff]/);
  expect(tr("zh-TW", "save")).not.toBe("保存");
});

it("resolves the actual system locale while accepting legacy preferences", () => {
  expect(resolveUiLang("system", "pt-BR")).toBe("pt");
  expect(resolveUiLang("system", "zh-Hant-HK")).toBe("zh-TW");
  expect(resolveUiLang("system", "en-US")).toBe("en");
  expect(languageTag(resolveUiLang("zh"))).toBe("zh-CN");
});

it("keeps groove feel dropdown labels compact without parenthetical hints", () => {
  expect(tr("zh", "feelStraight")).toBe("直拍");
  expect(tr("zh", "feelShuffle8")).toBe("Shuffle");
  expect(tr("en", "feelStraight")).toBe("Straight");
  expect(tr("en", "feelShuffle8")).toBe("Shuffle");
});
