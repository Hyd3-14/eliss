import { fileBytes } from "./files";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 画像ファイルを開いたときにエディタの代わりに出す表示 */
export function ImagePreview(props: { path: string; content: string }) {
  return (
    <figure class="image-preview">
      {/* 保存内容が外部の URL でも読みに行かないよう、data URL だけを表示する */}
      <img src={props.content.startsWith("data:") ? props.content : undefined} alt={props.path} />
      <figcaption>
        {props.path.replace(/^.*\//, "")}・{formatSize(fileBytes(props.path, props.content).length)}
      </figcaption>
    </figure>
  );
}
