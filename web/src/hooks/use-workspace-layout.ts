import { createEffect, createSignal, flush } from "solid-js";
import {
  LAYOUT_STORAGE_KEY,
  loadLayout,
  MOBILE_QUERY,
  switchPurpose,
  type Layout,
  type Purpose,
  type Tab,
} from "../layout";

/** ペインの配置（ツリー・コメント欄の開閉、表示モード、目的モード）と、モバイルのタブ */
export function useWorkspaceLayout() {
  const [layout, setLayout] = createSignal<Layout>(loadLayout(localStorage));
  const [treeAutoCollapsed, setTreeAutoCollapsed] = createSignal(false);
  const updateLayout = (patch: Partial<Layout>) => setLayout((prev) => ({ ...prev, ...patch }));
  const isMobile = () => window.matchMedia?.(MOBILE_QUERY).matches ?? false;
  const toggleTree = () => {
    setTreeAutoCollapsed(false);
    updateLayout({ treeOpen: !layout().treeOpen });
  };
  const openReview = () => {
    if (!isMobile() && layout().treeOpen) {
      setTreeAutoCollapsed(true);
      updateLayout({ reviewOpen: true, treeOpen: false });
      return;
    }
    updateLayout({ reviewOpen: true });
  };
  const closeReview = () => {
    if (treeAutoCollapsed()) {
      setTreeAutoCollapsed(false);
      updateLayout({ reviewOpen: false, treeOpen: true });
      return;
    }
    updateLayout({ reviewOpen: false });
  };
  const toggleReview = () => {
    if (layout().reviewOpen) closeReview();
    else openReview();
  };
  const changePurpose = (purpose: Purpose) => {
    const prev = layout();
    if (purpose === "review" && prev.purpose !== "review" && prev.treeOpen && !isMobile()) {
      setTreeAutoCollapsed(true);
    } else if (purpose !== "review") {
      setTreeAutoCollapsed(false);
    }
    setLayout((current) => switchPurpose(current, purpose));
  };
  createEffect(
    () => layout(),
    (next) => {
      try {
        localStorage.setItem(LAYOUT_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // 保存できなくても、画面の配置の変更は止めない
      }
    },
  );
  const treeSide = () => (layout().swapped ? "right" : "left");
  const reviewSide = () => (layout().swapped ? "left" : "right");
  const [tab, setTab] = createSignal<Tab>("edit");
  // エディタへ移動する操作は、エディタが見えない表示では先に見える状態へ戻す。
  // コメントタブはシートの上にエディタが見えるので切り替えない
  const revealEditor = () => {
    if (layout().mode === "preview") updateLayout({ mode: "split" });
    if (tab() === "files" || tab() === "preview") setTab("edit");
    flush();
  };

  return {
    layout,
    updateLayout,
    isMobile,
    toggleTree,
    openReview,
    closeReview,
    toggleReview,
    changePurpose,
    treeSide,
    reviewSide,
    tab,
    setTab,
    revealEditor,
  };
}

export type WorkspaceLayout = ReturnType<typeof useWorkspaceLayout>;
