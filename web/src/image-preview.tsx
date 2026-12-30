import { Show } from "solid-js";
import { fileBytes, imageTypeOf } from "./files";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** バイナリを開いたときにエディタの代わりに出す表示。画像以外（PDF）は名前とサイズだけ */
export function ImagePreview(props: { path: string; content: string }) {
  return (
    <figure class="image-preview">
      <Show when={imageTypeOf(props.path)}>
        {/* 保存内容が外部の URL でも読みに行かないよう、data URL だけを表示する */}
        <img src={props.content.startsWith("data:") ? props.content : undefined} alt={props.path} />
      </Show>
      <figcaption>
        {props.path.replace(/^.*\//, "")}・{formatSize(fileBytes(props.path, props.content).length)}
      </figcaption>
    </figure>
  );
}
