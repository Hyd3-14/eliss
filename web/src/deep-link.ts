import { normalizeRemoteRootPath } from "./projects";

export interface RepoDeepLink {
  readonly owner: string;
  readonly repo: string;
  readonly fullName: string;
  readonly rootPath?: string;
}

export type RepoDeepLinkParseResult =
  | { readonly kind: "none" }
  | { readonly kind: "valid"; readonly link: RepoDeepLink }
  | { readonly kind: "invalid_repo"; readonly rawRepo: string }
  | { readonly kind: "invalid_root_path"; readonly rawRoot: string };

const REPO_SEGMENT_RE = /^[A-Za-z0-9_.-]+$/;

function isValidRepoSegment(segment: string): boolean {
  return segment.length > 0 && segment !== "." && segment !== ".." && REPO_SEGMENT_RE.test(segment);
}

/**
 * URL クエリ（?repo=owner/repo&root=path/to/dir）からリモートリポジトリのディープリンクを解析する。
 */
export function parseRepoDeepLink(search: string): RepoDeepLinkParseResult {
  const params = new URLSearchParams(search);
  const rawRepo = params.get("repo");
  if (rawRepo === null || rawRepo.trim() === "") {
    return { kind: "none" };
  }
  const trimmedRepo = rawRepo.trim();
  const parts = trimmedRepo.split("/");
  if (parts.length !== 2 || !isValidRepoSegment(parts[0]) || !isValidRepoSegment(parts[1])) {
    return { kind: "invalid_repo", rawRepo: trimmedRepo };
  }
  const [owner, repo] = parts;

  const rawRoot = params.get("root");
  let rootPath: string | undefined;
  if (rawRoot !== null && rawRoot.trim() !== "") {
    try {
      rootPath = normalizeRemoteRootPath(rawRoot);
    } catch {
      return { kind: "invalid_root_path", rawRoot };
    }
  }

  return {
    kind: "valid",
    link: {
      owner,
      repo,
      fullName: `${owner}/${repo}`,
      ...(rootPath ? { rootPath } : {}),
    },
  };
}

/**
 * OAuth ログイン完了後にディープリンクへ戻るための安全な相対 returnTo URL を生成する。
 */
export function buildRepoDeepLinkReturnTo(link: RepoDeepLink): string {
  const params = new URLSearchParams({ repo: link.fullName });
  if (link.rootPath) {
    params.set("root", link.rootPath);
  }
  return `/?${params.toString()}`;
}

export function formatDeepLinkTarget(link: RepoDeepLink): string {
  return link.rootPath ? `${link.fullName}/${link.rootPath}` : link.fullName;
}
