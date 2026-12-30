import { createSignal, For } from "solid-js";
import { render } from "@solidjs/web";
import "./styles.css";
import { CommentComposer, CommentTrigger } from "./comment-composer";
import { DiagnosticsPanel } from "./editor";
import { FileTree } from "./file-tree";
import { Icon, ICON_NAMES } from "./icons";
import { CompileStatus, EngineBadge, OpenCommentsButton, SaveStatus } from "./status";
import {
  LayoutSwitch,
  PurposeSwitch,
  ResizeHandle,
  SidebarToggle,
  TabBar,
  type Tab,
  type ViewMode,
} from "./layout";
import { PdfToolbar } from "./pdf-viewer";
import type { ResolvedThread, ReviewStatus } from "./review";
import { ReviewPanel } from "./review-panel";
import { THEME_ICON, THEME_LABEL, type Theme } from "./theme";
import type { Diagnostic } from "./typst";

/**
 * 軽量デザインカタログ（Issue #86）。トークン・全部品・状態マトリクス・
 * モーション確認枠を3テーマ横断で1ページに並べ、静止画でも比較できるようにする。
 * 撮影は web/capture-harness.mjs（?theme=light|dark|navy）。部品は実物を使い、
 * 状態は実セレクタと共有する静的クラス（state-hover 等）で再現する。
 */

function resolvedThread(id: string, status: ReviewStatus): ResolvedThread {
  return {
    path: `.review/threads/${id}.json`,
    range: status === "orphaned" ? null : { start: 0, end: 4 },
    status,
    position: { start: 0, end: 4, line: 1 },
    thread: {
      version: 1,
      id,
      target: "main.typ",
      anchor: { type: "TextQuoteSelector", exact: "検証する文", prefix: "", suffix: "" },
      position: { start: 0, end: 4, line: 1 },
      status,
      created_at: "2026-12-17T00:00:00.000Z",
      updated_at: "2026-12-17T00:00:00.000Z",
      comments: [
        {
          id: "cmt-000000000001",
          author: "tantan",
          created_at: "2026-12-17T00:00:00.000Z",
          body: "本文",
        },
      ],
    },
  };
}

const COLOR_TOKENS: Array<{ name: string; role: string }> = [
  { name: "--bg", role: "画面の地" },
  { name: "--surface", role: "パネルや入力欄の面" },
  { name: "--text", role: "本文" },
  { name: "--muted", role: "補助テキスト、解決状態" },
  { name: "--accent", role: "ブランド色、未対応状態、選択の罫" },
  { name: "--border", role: "罫線（入力欄など最小限の境界）" },
  { name: "--error-bg", role: "診断エラーの面" },
  { name: "--selected-bg", role: "選択中の一覧項目の面" },
  { name: "--on-accent", role: "アクセント地の上の文字" },
  { name: "--preview-bg", role: "プレビューの地" },
  { name: "--selection-bg", role: "エディタの選択範囲" },
  { name: "--active-line", role: "引用ブロックなどの薄い面" },
  { name: "--review-bg", role: "未対応コメントのハイライト" },
  { name: "--review-bg-selected", role: "選択中コメントのハイライト" },
  { name: "--review-resolved-bg", role: "解決コメントのハイライト" },
];

const FONT_TOKENS: Array<{ name: string; role: string }> = [
  { name: "--font-caption", role: "11px / バッジ、メタ情報" },
  { name: "--font-small", role: "12px / ボタン、パネルの見出し、状態表示" },
  { name: "--font-body", role: "12.5px / パネル本文、ファイルツリー" },
  { name: "--font-editor", role: "13px / エディタ本文、プレビューの空表示" },
  { name: "--font-title", role: "15px / アプリのタイトル" },
];

const MOTION_TOKENS: Array<{ name: string; role: string }> = [
  { name: "--duration-fast", role: "120ms / ホバー・押下・入力の枠など短い遷移" },
  { name: "--duration-base", role: "200ms / 選択遷移・要素の出現" },
  { name: "--ease-out", role: "cubic-bezier(0.22, 1, 0.36, 1) / 減速するイージング" },
];

function initialTheme(): Theme {
  const param = new URLSearchParams(location.search).get("theme");
  return param === "dark" || param === "navy" ? param : "light";
}

const threads = [
  resolvedThread("thr-000000000001", "open"),
  resolvedThread("thr-000000000002", "resolved"),
  resolvedThread("thr-000000000003", "orphaned"),
];

const diagnostics: Diagnostic[] = [
  { severity: "error", path: "main.typ", line: 3, column: 5, message: "未知の変数です" },
  { severity: "warning", path: "main.typ", line: 7, column: 1, message: "ラベルが重複しています" },
];

const THEMES: Theme[] = ["light", "dark", "navy"];

function TokenTable(props: {
  title: string;
  rows: Array<{ name: string; role: string }>;
  swatch?: boolean;
}) {
  return (
    <div>
      <h3 class="harness-subtitle">{props.title}</h3>
      <table class="harness-table">
        <tbody>
          <For each={props.rows}>
            {(row) => (
              <tr>
                <td>
                  {props.swatch ? (
                    <span class="harness-swatch" style={`background: var(${row.name})`} />
                  ) : null}
                  <code>{row.name}</code>
                </td>
                <td>{row.role}</td>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

function Catalog() {
  const initial = initialTheme();
  const [theme, setTheme] = createSignal<Theme>(initial);
  const [playing, setPlaying] = createSignal(false);
  const [mode, setMode] = createSignal<ViewMode>("split");
  const [tab, setTab] = createSignal<Tab>("edit");
  const [width, setWidth] = createSignal(180);

  const applyThemeParam = (next: Theme) => {
    setTheme(next);
    if (next === "light") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = next;
    const url = new URL(location.href);
    url.searchParams.set("theme", next);
    history.replaceState(null, "", url);
  };
  // 初期テーマを URL パラメータで反映する（撮影スクリプトの入口）
  if (initial !== "light") document.documentElement.dataset.theme = initial;

  return (
    <main class="harness-wrap">
      <header class="catalog-head">
        <h1 class="catalog-title">Eliss デザインカタログ</h1>
        <div class="harness-row" role="group" aria-label="テーマ切り替え">
          <span class="harness-label">テーマ:</span>
          <For each={THEMES}>
            {(t) => (
              <button
                type="button"
                class="button theme-toggle"
                aria-pressed={theme() === t ? "true" : "false"}
                onClick={() => applyThemeParam(t)}
              >
                {THEME_LABEL[t]}
              </button>
            )}
          </For>
        </div>
        <p class="harness-note">
          トークン・全部品・状態マトリクス・モーション確認枠を1ページにまとめた撮影用カタログです。テーマは
          ?theme=light|dark|navy でも切り替えられます。
        </p>
      </header>

      <section class="harness-section" aria-label="トークン一覧">
        <h2 class="harness-heading">トークン一覧</h2>
        <div class="harness-grid">
          <TokenTable title="色（テーマごとに値が変わる）" rows={COLOR_TOKENS} swatch />
          <div>
            <TokenTable
              title="文字サイズ・角丸"
              rows={[...FONT_TOKENS, { name: "--radius", role: "2px / ボタン、バッジ、入力欄" }]}
            />
            <TokenTable title="モーション（時間・イージング）" rows={MOTION_TOKENS} />
          </div>
        </div>
      </section>

      <section class="harness-section" aria-label="アイコン一覧">
        <h2 class="harness-heading">アイコン（Lucide）</h2>
        <div class="harness-row">
          <For each={ICON_NAMES}>
            {(name) => (
              <span>
                <Icon name={name} /> <code>{name}</code>
              </span>
            )}
          </For>
        </div>
        <div class="harness-row">
          <For each={THEMES}>
            {(t) => (
              <button type="button" class="button theme-toggle">
                <Icon name={THEME_ICON[t]} />
                {THEME_LABEL[t]}
              </button>
            )}
          </For>
          <button type="button" class="button">
            <Icon name="download" />
            PDFを保存
          </button>
        </div>
      </section>

      <section class="harness-section" aria-label="ボタンバッジとフォーム">
        <h2 class="harness-heading">ボタン・バッジ・フォーム</h2>
        <div class="harness-row">
          <button type="button" class="button">
            主ボタン
          </button>
          <button type="button" class="button theme-toggle">
            副ボタン
          </button>
          <a class="button" href="#/harness">
            リンクボタン
          </a>
          <button type="button" class="button" aria-disabled="true">
            無効な主ボタン
          </button>
          <button type="button" class="button theme-toggle" disabled>
            無効な副ボタン
          </button>
          <select class="entry-select" aria-label="選択欄">
            <option>main.typ</option>
            <option>chapters/intro.typ</option>
          </select>
        </div>
        <div class="harness-row" role="group" aria-label="エンジンと状態">
          <EngineBadge engine="typst" />
          <EngineBadge engine="tex" />
          <CompileStatus state="waiting" text="待機中…" />
          <CompileStatus state="running" text="パッケージを取得中…" detail="jlreq.tar.xz" />
          <CompileStatus state="running" text="コンパイル中…" detail="2回目 3ページ" />
          <CompileStatus state="success" text="コンパイル成功" />
          <CompileStatus state="error" text="エラー 2件" />
        </div>
        <div
          class="harness-row harness-header"
          role="group"
          aria-label="保存状態と未対応コメント数、PDFの保存"
        >
          <SaveStatus state="saved" />
          <SaveStatus state="saving" />
          <SaveStatus state="failed" />
          <OpenCommentsButton count={3} onClick={() => {}} />
          <div class="header-actions">
            <a class="button" href="#/harness" download="main.pdf">
              <Icon name="download" />
              PDFを保存
            </a>
          </div>
        </div>
        <div class="harness-row">
          <span class="review-badge">未対応</span>
          <span class="review-badge badge-resolved">解決</span>
          <span class="review-badge badge-orphaned">孤児</span>
        </div>
        <div class="harness-row">
          <button type="button" class="button review-status">
            <Icon name="circle-check" />
            解決
          </button>
          <button type="button" class="button review-status">
            <Icon name="rotate-ccw" />
            再オープン
          </button>
          <button type="button" class="button review-filter" aria-pressed="false">
            <Icon name="list-filter" />
            未対応のみ
          </button>
          <button type="button" class="button review-filter" aria-pressed="true">
            <Icon name="list-filter" />
            未対応のみ
          </button>
        </div>
        <div class="harness-grid">
          <form class="file-add" onSubmit={(e) => e.preventDefault()}>
            <input
              type="text"
              placeholder="chapter.typ"
              aria-label="新しいファイルのパス（フォーム例）"
            />
            <button type="submit">追加</button>
            <button
              type="button"
              class="file-import"
              aria-label="画像・PDF・bibを取り込む（フォーム例）"
            >
              <Icon name="image-plus" />
            </button>
          </form>
          <div class="review-add">
            <label for="harness-form-draft">コメントを付ける（フォーム例）</label>
            <textarea id="harness-form-draft" rows={2} placeholder="フォーム入力の例" />
          </div>
        </div>
        <div class="harness-row" role="group" aria-label="選択範囲へのコメント入力">
          <div class="comment-tooltip">
            <CommentTrigger onOpen={() => {}} />
          </div>
          <div class="comment-tooltip harness-composer">
            <CommentComposer onSave={() => undefined} onClose={() => {}} />
          </div>
        </div>
        <p class="harness-note">
          入力欄だけは識別のために枠を残します。ペインやパネルの境界は面色の差で分けます。
        </p>
      </section>

      <section class="harness-section" aria-label="ペイン配置">
        <h2 class="harness-heading">ペイン配置（表示モード・開閉・入れ替え・境界）</h2>
        <div class="harness-row">
          <PurposeSwitch purpose="compare" onChange={() => {}} />
          <LayoutSwitch mode={mode()} onChange={setMode} />
          <SidebarToggle name="ファイル一覧" side="left" open onToggle={() => {}} />
          <SidebarToggle name="ファイル一覧" side="left" open={false} onToggle={() => {}} />
          <SidebarToggle name="コメント欄" side="right" open onToggle={() => {}} />
          <SidebarToggle name="コメント欄" side="right" open={false} onToggle={() => {}} />
          <button type="button" class="icon-button" aria-label="サイドバーの左右を入れ替える">
            <Icon name="arrow-left-right" />
          </button>
          <button type="button" class="icon-button state-hover" aria-label="ホバーの例">
            <Icon name="arrow-left-right" />
          </button>
        </div>
        <div class="harness-row harness-handles">
          <ResizeHandle
            class=""
            label="境界（通常）"
            value={width()}
            limits={[120, 420]}
            direction={1}
            onChange={setWidth}
          />
          <ResizeHandle
            class="state-hover"
            label="境界（ホバー）"
            value={width()}
            limits={[120, 420]}
            direction={1}
            onChange={setWidth}
          />
        </div>
      </section>

      <section class="harness-section" aria-label="下部タブ">
        <h2 class="harness-heading">下部タブ（760px 以下）</h2>
        <div class="harness-tabs">
          <TabBar tab={tab()} onChange={setTab} />
        </div>
      </section>

      <section class="harness-section" aria-label="PDFの操作バー">
        <h2 class="harness-heading">PDFの操作バー（幅に合わせる・ページ全体・倍率指定）</h2>
        <PdfToolbar
          view={{ page: 1, total: 5, scale: 0.87, zoom: "width" }}
          onPage={() => {}}
          onZoom={() => {}}
        />
        <PdfToolbar
          view={{ page: 2, total: 5, scale: 0.61, zoom: "page" }}
          onPage={() => {}}
          onZoom={() => {}}
        />
        <PdfToolbar
          view={{ page: 5, total: 5, scale: 4, zoom: 4 }}
          onPage={() => {}}
          onZoom={() => {}}
        />
      </section>

      <section class="harness-section" aria-label="状態マトリクス">
        <h2 class="harness-heading">状態マトリクス（通常／ホバー／押下／フォーカス／無効）</h2>
        <p class="harness-note">
          静的クラス（state-hover / state-active / state-focus /
          state-disabled）で実セレクタと同じ見た目を再現し、静止画でも比較できます。
        </p>
        <table class="harness-table harness-matrix">
          <thead>
            <tr>
              <th>部品</th>
              <th>通常</th>
              <th>ホバー</th>
              <th>押下</th>
              <th>フォーカス</th>
              <th>無効</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>主ボタン</td>
              <td>
                <button type="button" class="button">
                  保存
                </button>
              </td>
              <td>
                <button type="button" class="button state-hover">
                  保存
                </button>
              </td>
              <td>
                <button type="button" class="button state-active">
                  保存
                </button>
              </td>
              <td>
                <button type="button" class="button state-focus">
                  保存
                </button>
              </td>
              <td>
                <button type="button" class="button" aria-disabled="true">
                  保存
                </button>
              </td>
            </tr>
            <tr>
              <td>副ボタン</td>
              <td>
                <button type="button" class="button theme-toggle">
                  切替
                </button>
              </td>
              <td>
                <button type="button" class="button theme-toggle state-hover">
                  切替
                </button>
              </td>
              <td>
                <button type="button" class="button theme-toggle state-active">
                  切替
                </button>
              </td>
              <td>
                <button type="button" class="button theme-toggle state-focus">
                  切替
                </button>
              </td>
              <td>
                <button type="button" class="button theme-toggle" disabled>
                  切替
                </button>
              </td>
            </tr>
            <tr>
              <td>入力欄</td>
              <td>
                <span class="file-add">
                  <input type="text" value="main.typ" aria-label="入力欄 通常" />
                </span>
              </td>
              <td>
                <span class="file-add">
                  <input
                    type="text"
                    class="state-hover"
                    value="main.typ"
                    aria-label="入力欄 ホバー"
                  />
                </span>
              </td>
              <td>
                <span class="file-add">
                  <input
                    type="text"
                    class="state-active"
                    value="main.typ"
                    aria-label="入力欄 押下"
                  />
                </span>
              </td>
              <td>
                <span class="file-add">
                  <input
                    type="text"
                    class="state-focus"
                    value="main.typ"
                    aria-label="入力欄 フォーカス"
                  />
                </span>
              </td>
              <td>
                <span class="file-add">
                  <input type="text" disabled value="main.typ" aria-label="入力欄 無効" />
                </span>
              </td>
            </tr>
            <tr>
              <td>ファイル項目</td>
              <td>
                <nav class="file-tree" aria-label="ファイル項目 通常">
                  <ul>
                    <li>
                      <button type="button" class="file-name">
                        main.typ
                      </button>
                    </li>
                  </ul>
                </nav>
              </td>
              <td>
                <nav class="file-tree" aria-label="ファイル項目 ホバー">
                  <ul>
                    <li class="state-hover">
                      <button type="button" class="file-name">
                        intro.typ
                      </button>
                      <button type="button" class="file-action" aria-label="名前を変更の例">
                        <Icon name="pencil" />
                      </button>
                      <button type="button" class="file-action state-hover" aria-label="削除の例">
                        <Icon name="x" />
                      </button>
                    </li>
                  </ul>
                </nav>
              </td>
              <td>
                <nav class="file-tree" aria-label="ファイル項目 押下">
                  <ul>
                    <li class="state-active">
                      <button type="button" class="file-name">
                        main.typ
                      </button>
                    </li>
                  </ul>
                </nav>
              </td>
              <td>
                <nav class="file-tree" aria-label="ファイル項目 フォーカス">
                  <ul>
                    <li>
                      <button type="button" class="file-name state-focus">
                        main.typ
                      </button>
                    </li>
                  </ul>
                </nav>
              </td>
              <td>
                <nav class="file-tree" aria-label="ファイル項目 無効">
                  <ul>
                    <li>
                      <button type="button" class="file-name" disabled>
                        main.typ
                      </button>
                    </li>
                  </ul>
                </nav>
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <section class="harness-section" aria-label="パネルとツリー">
        <h2 class="harness-heading">ファイルツリー・レビューパネル・診断パネル</h2>
        <div class="harness-grid">
          <FileTree
            paths={["main.typ", "chapters/intro.typ", "chapters/methods.typ", "references.typ"]}
            active="main.typ"
            entry="chapters/intro.typ"
            onSetEntry={() => {}}
            onSelect={() => {}}
            onAdd={() => {}}
            onDelete={() => {}}
            onRename={() => {}}
          />
          <div>
            <ReviewPanel
              threads={threads}
              text="検証する文"
              onAccept={() => {}}
              otherCount={0}
              selectedId="thr-000000000001"
              onSelect={() => {}}
              onAdd={() => undefined}
              onReply={() => {}}
              onStatusChange={() => {}}
            />
          </div>
        </div>
        <DiagnosticsPanel diagnostics={diagnostics} entry="main.typ" onSelect={() => {}} />
      </section>

      <section class="harness-section" aria-label="モーション確認枠">
        <h2 class="harness-heading">モーション確認枠</h2>
        <div class="motion-demo">
          <button
            type="button"
            class="button"
            aria-pressed={playing() ? "true" : "false"}
            onClick={() => setPlaying(!playing())}
          >
            {playing() ? "スライドを戻す" : "スライドを再生"}
          </button>
          <div class={`motion-demo-box${playing() ? " is-playing" : ""}`} aria-hidden="true" />
          <p class="harness-note">
            ボタンのホバー・押下（縮小）、一覧項目の選択遷移、項目の出現（@starting-style）の確認枠です。空間移動は
            prefers-reduced-motion: no-preference
            の環境だけで行い、動きを減らす設定では色の変化だけが残ります。
          </p>
        </div>
      </section>
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("#root がありません");
render(() => <Catalog />, root);
