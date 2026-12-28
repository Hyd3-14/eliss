export const MAX_BLOB_BYTES = 5 * 1024 * 1024;
export const MAX_COMMIT_CHANGES = 200;
export const MAX_COMMIT_TOTAL_BYTES = 10 * 1024 * 1024;
export const MAX_COMMIT_BODY_BYTES = 12 * 1024 * 1024;
export const GITHUB_FETCH_TIMEOUT_MS = 15_000;

const GITHUB_OWNER_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const GITHUB_REPO_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
const GIT_SHA_PATTERN = /^[0-9a-f]{40}$/i;
const INVALID_BRANCH_CHARS = /[\s~^:?*[\\]/;

export function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

export function isValidGitHubOwner(value: string): boolean {
  if (!GITHUB_OWNER_PATTERN.test(value)) {
    return false;
  }
  return !value.includes("--");
}

export function isValidGitHubRepo(value: string): boolean {
  if (!GITHUB_REPO_PATTERN.test(value)) {
    return false;
  }
  return value !== "." && value !== "..";
}

export function isValidGitSha(value: string): boolean {
  return GIT_SHA_PATTERN.test(value);
}

export function normalizeGitSha(value: string): string {
  return value.toLowerCase();
}

export function isValidRepoPath(value: string): boolean {
  if (
    value.length === 0 ||
    value.startsWith("/") ||
    value.endsWith("/") ||
    value.includes("\\") ||
    hasControlCharacter(value)
  ) {
    return false;
  }
  const segments = value.split("/");
  return segments.every(
    (segment) =>
      segment.length > 0 && segment !== "." && segment !== ".." && segment.toLowerCase() !== ".git",
  );
}

export function isValidBranchName(value: string): boolean {
  if (
    value.length === 0 ||
    value.startsWith("/") ||
    value.endsWith("/") ||
    value.endsWith(".") ||
    value.endsWith(".lock") ||
    value.includes("..") ||
    value.includes("//") ||
    value.includes("@{") ||
    value === "@" ||
    hasControlCharacter(value) ||
    INVALID_BRANCH_CHARS.test(value)
  ) {
    return false;
  }
  return value.split("/").every((segment) => segment.length > 0 && !segment.startsWith("."));
}

export function encodeGitRefPath(ref: string): string {
  return ref
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function copyRateLimitHeaders(source: Headers, target: Headers): void {
  const retryAfter = source.get("retry-after");
  if (retryAfter !== null) {
    target.set("Retry-After", retryAfter);
  }
  const rateLimitReset = source.get("x-ratelimit-reset");
  if (rateLimitReset !== null) {
    target.set("X-RateLimit-Reset", rateLimitReset);
  }
  const rateLimitRemaining = source.get("x-ratelimit-remaining");
  if (rateLimitRemaining !== null) {
    target.set("X-RateLimit-Remaining", rateLimitRemaining);
  }
}

export function isIfNoneMatchHit(header: string, etag: string): boolean {
  return header
    .split(",")
    .map((part) => part.trim().replace(/^W\//i, ""))
    .some((part) => part === "*" || part === etag);
}

export function withTimeoutSignal(
  init: RequestInit | undefined,
  timeoutMs = GITHUB_FETCH_TIMEOUT_MS,
): RequestInit {
  if (init?.signal !== undefined || typeof AbortSignal.timeout !== "function") {
    return init ?? {};
  }
  return {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  };
}
