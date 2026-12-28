import { describe, expect, it } from "vitest";
import { buildReviewDecorations } from "../src/editor";
import {
  buildAnchor,
  createThread,
  loadThreads,
  locateAnchor,
  makePosition,
  nowIso,
  parseThread,
  resolveThreads,
  SAMPLE_EXACT,
  SAMPLE_SUGGESTION,
  sampleThread,
  selectionOrSentenceRange,
  sentenceRange,
  serializeThread,
  threadPath,
  withResolvedPosition,
} from "../src/review";

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const THREAD_ID_RE = /^thr-[0-9a-f]{12}$/;
const COMMENT_ID_RE = /^cmt-[0-9a-f]{12}$/;

function threadFiles(text: string) {
  const thread = createThread({
    target: "main.typ",
    text,
    start: text.indexOf("対象の文です"),
    end: text.indexOf("対象の文です") + "対象の文です".length,
    body: "確認して",
    createdAt: "2026-12-14T00:00:00Z",
    threadId: "thr-aaaaaaaaaaaa",
    commentId: "cmt-aaaaaaaaaaaa",
  });
  return { thread, files: { "main.typ": text, [threadPath(thread.id)]: serializeThread(thread) } };
}

describe("locateAnchor（仕様の再アンカー手順）", () => {
  it("完全一致が1件ならその位置を返す", () => {
    const text = "前文です。対象の文です。後文です。";
    expect(locateAnchor(text, buildAnchor(text, 5, 11))).toEqual({ start: 5, end: 11 });
  });

  it("ラベルが1件だけあれば、引用文が重複していてもラベル位置を優先する", () => {
    const text = "重複する文。重複する文 <tab:results> 後文";
    const anchor = {
      exact: "重複する文",
      prefix: "",
      suffix: "",
      label: "tab:results",
    };
    const found = locateAnchor(text, anchor, { start: 0 });
    expect(found).toEqual({
      start: text.indexOf("<tab:results>"),
      end: text.indexOf("<tab:results>") + "<tab:results>".length,
    });
  });

  it("ラベルが見つからなければ引用文へ戻る", () => {
    const text = "引用文だけ$ x <eq:a>";
    expect(
      locateAnchor(text, { exact: "引用文だけ", prefix: "", suffix: "", label: "gone" }),
    ).toEqual({ start: 0, end: 5 });
  });

  it("ラベルが重複するときも引用文へ戻る", () => {
    const text = "<dup> 引用文 <dup>";
    expect(locateAnchor(text, { exact: "引用文", prefix: "", suffix: "", label: "dup" })).toEqual({
      start: 6,
      end: 9,
    });
  });

  it("複数件あれば文脈（prefix / suffix）で1件に絞る", () => {
    const text = "同じ兄。同じ文です。同じ弟。同じ文です。同じ末。";
    const anchor = { exact: "同じ文です", prefix: "同じ兄。", suffix: "。同じ弟" };
    expect(locateAnchor(text, anchor)).toEqual({
      start: text.indexOf("同じ文です"),
      end: text.indexOf("同じ文です") + 5,
    });
  });

  it("文脈で絞れなければ前回の位置に一番近い候補を採る", () => {
    const text = "対象です。間。対象です。間。対象です。";
    // 候補は 0 / 7 / 14。2件目の近くに position を置く
    expect(locateAnchor(text, { exact: "対象です", prefix: "", suffix: "" }, { start: 9 })).toEqual(
      { start: 7, end: 11 },
    );
  });

  it("前回の位置から等距離の候補が並ぶときは決めず null（孤児）", () => {
    // 候補は 0 と 4。position.start=2 では両方とも距離 2 で並ぶ
    const text = "対象です対象です";
    expect(locateAnchor(text, { exact: "対象", prefix: "", suffix: "" }, { start: 2 })).toBeNull();
  });

  it("position が無くて曖昧なときは決めず null", () => {
    const text = "対象です。対象です。";
    expect(locateAnchor(text, { exact: "対象です", prefix: "", suffix: "" })).toBeNull();
  });

  it("引用文が無ければ null", () => {
    expect(locateAnchor("何も無い", { exact: "消えた文", prefix: "", suffix: "" })).toBeNull();
  });
});

describe("buildAnchor / makePosition", () => {
  it("文脈は最大32文字に切り、行番号は1始まりで数える", () => {
    const text = `${"あ".repeat(40)}対象${"い".repeat(40)}\n次行`;
    const start = 40;
    const anchor = buildAnchor(text, start, start + 2);
    expect(anchor).toEqual({
      type: "TextQuoteSelector",
      exact: "対象",
      prefix: "あ".repeat(32),
      suffix: "い".repeat(32),
    });
    expect(makePosition(text, start, start + 2)).toEqual({ start, end: start + 2, line: 1 });
    expect(makePosition(text, text.length - 2, text.length)).toEqual({
      start: text.length - 2,
      end: text.length,
      line: 2,
    });
  });
});

describe("createThread と serializeThread", () => {
  const text = "前文です。対象の文です。後文です。";
  const start = text.indexOf("対象の文です");

  it("仕様どおりのスレッド実体を作る（ID・時刻・author・状態）", () => {
    const thread = createThread({
      target: "main.typ",
      text,
      start,
      end: start + 6,
      body: "ここを直して",
      createdAt: "2026-12-14T01:02:03Z",
      threadId: "thr-0123456789ab",
      commentId: "cmt-0123456789ab",
    });
    expect(thread.version).toBe(1);
    expect(thread.id).toMatch(THREAD_ID_RE);
    expect(thread.status).toBe("open");
    expect(thread.created_at).toBe("2026-12-14T01:02:03Z");
    expect(thread.updated_at).toBe(thread.created_at);
    expect(thread.anchor).toEqual({
      type: "TextQuoteSelector",
      exact: "対象の文です",
      prefix: "前文です。",
      suffix: "。後文です。",
    });
    expect(thread.position).toEqual({ start, end: start + 6, line: 1 });
    expect(thread.comments).toHaveLength(1);
    expect(thread.comments[0]).toMatchObject({
      id: "cmt-0123456789ab",
      author: "local",
      created_at: "2026-12-14T01:02:03Z",
      body: "ここを直して",
    });
    expect(thread.comments[0].id).toMatch(COMMENT_ID_RE);
  });

  it("省略時は現在時刻とランダム ID で形式どおりになる", () => {
    const thread = createThread({ target: "main.typ", text, start, end: start + 6, body: "b" });
    expect(thread.id).toMatch(THREAD_ID_RE);
    expect(thread.comments[0].id).toMatch(COMMENT_ID_RE);
    expect(thread.created_at).toMatch(ISO_RE);
    expect(nowIso()).toMatch(ISO_RE);
  });

  it("直列化は JSON として読み戻せ、末尾改行が付く", () => {
    const thread = createThread({
      target: "main.typ",
      text,
      start,
      end: start + 6,
      body: "本文",
      createdAt: "2026-12-14T01:02:03Z",
      threadId: "thr-0123456789ab",
      commentId: "cmt-0123456789ab",
    });
    const serialized = serializeThread(thread);
    expect(serialized.endsWith("\n")).toBe(true);
    expect(JSON.parse(serialized)).toEqual(thread);
    expect(parseThread(serialized)).toEqual(thread);
    expect(threadPath(thread.id)).toBe(".review/threads/thr-0123456789ab.json");
  });

  it("空の範囲と空の本文は拒否する", () => {
    expect(() =>
      createThread({ target: "main.typ", text, start, end: start, body: "b" }),
    ).toThrow();
    expect(() =>
      createThread({ target: "main.typ", text, start, end: start + 1, body: "  " }),
    ).toThrow();
  });
});

describe("loadThreads", () => {
  it(".review/threads/*.json だけを読み、壊れたファイルや未知 version は外す", () => {
    const { thread, files } = threadFiles("対象の文です");
    const good = serializeThread(thread);
    const unknownField = `${good.slice(0, -2)},\n  "x_note": "残す"\n}\n`;
    const loaded = loadThreads({
      ...files,
      ".review/threads/thr-bbbbbbbbbbbb.json": unknownField.replace(
        '"thr-aaaaaaaaaaaa"',
        '"thr-bbbbbbbbbbbb"',
      ),
      ".review/threads/thr-cccccccccccc.json": "{not json",
      ".review/threads/thr-dddddddddddd.json": good.replace('"version": 1', '"version": 2'),
      ".review/threads/readme.txt": "ignore",
      "chapters/a.typ": "= A",
    });
    expect(loaded.map((e) => e.path)).toEqual([
      ".review/threads/thr-aaaaaaaaaaaa.json",
      ".review/threads/thr-bbbbbbbbbbbb.json",
    ]);
    // 未知フィールドは保持される（書き戻しで消さないため）
    expect(loaded[1].thread.x_note).toBe("残す");
  });

  it("必須項目を欠くスレッドは読まない", () => {
    expect(parseThread(JSON.stringify({ version: 1, id: "thr-aaaaaaaaaaaa" }))).toBeNull();
    expect(parseThread("[]")).toBeNull();
  });
});

describe("resolveThreads（本文編集後の追従と孤児化）", () => {
  it("前に行が増えても引用文で新しい位置へ追従する", () => {
    const { files } = threadFiles("対象の文です。\n");
    const edited = { ...files, "main.typ": "新しく足した行。\n対象の文です。\n" };
    const [resolved] = resolveThreads(loadThreads(edited), edited);
    expect(resolved.range).toEqual({
      start: "新しく足した行。\n".length,
      end: "新しく足した行。\n".length + 6,
    });
    expect(resolved.status).toBe("open");
    expect(resolved.position.line).toBe(2);
  });

  it("引用文が消えれば orphaned になり、最後の位置を残す", () => {
    const { files } = threadFiles("対象の文です。\n");
    const edited = { ...files, "main.typ": "書き換えた。\n" };
    const [resolved] = resolveThreads(loadThreads(edited), edited);
    expect(resolved.range).toBeNull();
    expect(resolved.status).toBe("orphaned");
    expect(resolved.position).toEqual({ start: 0, end: 6, line: 1 });
  });

  it("引用文が戻れば orphaned から open へ戻る", () => {
    const { thread } = threadFiles("対象の文です。\n");
    const orphaned = { ...thread, status: "orphaned" as const };
    const files = {
      "main.typ": "対象の文です。\n",
      [threadPath(thread.id)]: serializeThread(orphaned),
    };
    const [resolved] = resolveThreads(loadThreads(files), files);
    expect(resolved.range).not.toBeNull();
    expect(resolved.status).toBe("open");
  });

  it("resolved は引用文が消えても resolved のまま（Python の reanchor と同じ）", () => {
    const { thread } = threadFiles("対象の文です。\n");
    const resolvedThread = { ...thread, status: "resolved" as const };
    const files = {
      "main.typ": "消えた。\n",
      [threadPath(thread.id)]: serializeThread(resolvedThread),
    };
    const [resolved] = resolveThreads(loadThreads(files), files);
    expect(resolved.range).toBeNull();
    expect(resolved.status).toBe("resolved");
  });

  it("書き戻しは位置・状態が変わったときだけ新しい実体を返し、未知フィールドを残す", () => {
    const { thread, files } = threadFiles("対象の文です。\n");
    const withNote = { ...thread, x_note: "keep" };
    const base = { ...files, [threadPath(thread.id)]: serializeThread(withNote) };
    const [same] = resolveThreads(loadThreads(base), base);
    expect(withResolvedPosition(same, "2026-12-14T02:00:00Z")).toBeNull();

    const edited = { ...base, "main.typ": "前に行。\n対象の文です。\n" };
    const [moved] = resolveThreads(loadThreads(edited), edited);
    const updated = withResolvedPosition(moved, "2026-12-14T02:00:00Z");
    expect(updated?.position.line).toBe(2);
    expect(updated?.updated_at).toBe("2026-12-14T02:00:00Z");
    expect(updated?.x_note).toBe("keep");
  });
});

describe("sentenceRange / selectionOrSentenceRange", () => {
  const text = "一文目です。二文目です。\n三文目です。";

  it("選択があればその範囲をそのまま使う", () => {
    expect(selectionOrSentenceRange(text, 10, 4)).toEqual({ start: 4, end: 10 });
  });

  it("選択が無ければカーソルのある文に広げる（ 。 を含める）", () => {
    // 「二文目です。」の途中
    expect(selectionOrSentenceRange(text, 7, 7)).toEqual({ start: 6, end: 12 });
    expect(text.slice(6, 12)).toBe("二文目です。");
  });

  it("改行も文の区切りにする", () => {
    expect(sentenceRange(text, text.indexOf("三文目"))).toEqual({
      start: text.indexOf("三文目"),
      end: text.length,
    });
  });

  it("英文は空白に続く . で区切る（小数は区切らない）", () => {
    const english = "First sentence. Second part is 1.5 times. Third one.";
    const range = sentenceRange(english, english.indexOf("Second"));
    expect(english.slice(range.start, range.end)).toBe("Second part is 1.5 times.");
  });

  it("空行では空の範囲になる", () => {
    expect(sentenceRange("一文。\n\n次文。", 4)).toEqual({ start: 4, end: 4 });
  });
});

describe("buildReviewDecorations", () => {
  it("範囲を切り詰め、空や文書外の範囲は捨てて、状態ごとにクラスを付ける", () => {
    const set = buildReviewDecorations(10, [
      { from: 2, to: 5, threadId: "thr-aaaaaaaaaaaa", status: "open" },
      { from: 8, to: 99, threadId: "thr-bbbbbbbbbbbb", status: "resolved", selected: true },
      { from: 5, to: 5, threadId: "thr-cccccccccccc", status: "open" },
      { from: 20, to: 30, threadId: "thr-dddddddddddd", status: "orphaned" },
    ]);
    const classes: string[] = [];
    const threads: string[] = [];
    // RangeCursor は生成時点で先頭の範囲を指し、next() は void を返す
    const cursor = set.iter();
    while (cursor.value) {
      classes.push(cursor.value.spec.class ?? "");
      threads.push(cursor.value.spec.attributes?.["data-review-thread"] ?? "");
      cursor.next();
    }
    expect(classes).toEqual([
      "cm-review-highlight cm-review-open",
      "cm-review-highlight cm-review-resolved cm-review-selected",
    ]);
    expect(threads).toEqual(["thr-aaaaaaaaaaaa", "thr-bbbbbbbbbbbb"]);
  });
});

describe("sampleThread", () => {
  it("サンプル原稿の文にアンカーを付け、解決できる", () => {
    const text = `= はじめに\n\n${SAMPLE_EXACT}\n`;
    const sample = sampleThread(text);
    expect(sample).not.toBeNull();
    expect(sample?.path).toBe(".review/threads/thr-000000000001.json");
    const files = { "main.typ": text, [sample!.path]: serializeThread(sample!.thread) };
    const [resolved] = resolveThreads(loadThreads(files), files);
    expect(resolved.status).toBe("open");
    expect(resolved.range).not.toBeNull();
    expect(text.slice(resolved.range!.start, resolved.range!.end)).toBe(SAMPLE_EXACT);
    expect(sample?.thread.comments[0]?.suggestion).toBe(SAMPLE_SUGGESTION);
  });

  it("引用文の無い本文では作らない", () => {
    expect(sampleThread("別の原稿")).toBeNull();
  });
});
