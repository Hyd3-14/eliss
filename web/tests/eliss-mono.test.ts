import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(import.meta.dirname, "../..");
const cssPath = resolve(repoRoot, "web/src/eliss-mono.css");
const stylesPath = resolve(repoRoot, "web/src/styles/tokens.css");
const oflPath = resolve(repoRoot, "web/public/fonts/eliss-mono/OFL.txt");
const licensesPath = resolve(repoRoot, "THIRD_PARTY_LICENSES.md");
const fontsDir = resolve(repoRoot, "web/public/fonts/eliss-mono");

function parseFontFaceBlocks(css: string): string[] {
  return [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map((match) => match[1]);
}

describe("Eliss Mono フォント配線（#142）", () => {
  it("ローカルに HackGen 系がある環境ではローカルフォントが最優先される", () => {
    const css = readFileSync(cssPath, "utf8");
    const blocks = parseFontFaceBlocks(css);
    expect(blocks.length).toBe(40);

    for (const block of blocks) {
      const srcMatch = block.match(/src:\s*([\s\S]*?);/);
      expect(srcMatch).not.toBeNull();
      const src = srcMatch?.[1] ?? "";
      const nfIndex = src.indexOf('local("HackGen Console NF")');
      const consoleIndex = src.indexOf('local("HackGen Console")');
      const urlIndex = src.indexOf("url(");
      expect(nfIndex).toBeGreaterThanOrEqual(0);
      expect(consoleIndex).toBeGreaterThanOrEqual(0);
      expect(urlIndex).toBeGreaterThan(nfIndex);
      expect(urlIndex).toBeGreaterThan(consoleIndex);
    }

    const styles = readFileSync(stylesPath, "utf8");
    const monoMatch = styles.match(/--font-editor-mono:\s*([\s\S]*?);/);
    expect(monoMatch).not.toBeNull();
    const stack = monoMatch?.[1] ?? "";
    const elissMonoIndex = stack.indexOf('"Eliss Mono"');
    expect(elissMonoIndex).toBeGreaterThan(0);
    for (const localName of [
      '"HackGen Console NF"',
      '"HackGen Console"',
      '"HackGen35 Console NF"',
      '"HackGen"',
    ]) {
      const index = stack.indexOf(localName);
      expect(index, localName).toBeGreaterThanOrEqual(0);
      expect(index, localName).toBeLessThan(elissMonoIndex);
    }
  });

  it("SIL OFL 1.1 の予約フォント名規定と著作権表記を満たす", () => {
    const css = readFileSync(cssPath, "utf8");
    const familyMatches = [...css.matchAll(/font-family:\s*([^;]+);/g)].map((match) =>
      match[1].trim(),
    );
    expect(familyMatches.length).toBe(40);
    for (const family of familyMatches) {
      expect(family).toBe('"Eliss Mono"');
      expect(family).not.toMatch(/HackGen|白源/);
    }

    expect(existsSync(oflPath)).toBe(true);
    const ofl = readFileSync(oflPath, "utf8");
    expect(ofl).toContain("SIL OPEN FONT LICENSE Version 1.1");
    expect(ofl).toContain("Yuko OTAWARA");

    expect(existsSync(licensesPath)).toBe(true);
    const licenses = readFileSync(licensesPath, "utf8");
    expect(licenses).toContain("Eliss Mono");
    expect(licenses).toContain("Yuko OTAWARA");
    expect(licenses).toContain("SIL Open Font License 1.1");
    expect(licenses).toContain("OFL.txt");

    const woff2Urls = [...css.matchAll(/url\("\/fonts\/eliss-mono\/([^"]+\.woff2)"\)/g)].map(
      (match) => match[1],
    );
    expect(woff2Urls.length).toBe(40);
    expect(new Set(woff2Urls).size).toBe(40);
    for (const fileName of woff2Urls) {
      const filePath = resolve(fontsDir, fileName);
      expect(existsSync(filePath), fileName).toBe(true);
      const sizeBytes = statSync(filePath).size;
      expect(sizeBytes, `${fileName} (${sizeBytes} bytes)`).toBeLessThan(512 * 1024);
    }
  });
});
