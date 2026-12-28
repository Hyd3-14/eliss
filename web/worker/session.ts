const TOKEN_VERSION_PREFIX = "v1.";
const AES_GCM_IV_BYTES = 12;
const AES_GCM_MIN_CIPHERTEXT_BYTES = 16;
const AES_256_KEY_BYTES = 32;

export const SESSION_COOKIE_NAME_SECURE = "__Host-eliss_session";
export const SESSION_COOKIE_NAME_LOCAL = "eliss_session";
export const OAUTH_STATE_COOKIE_NAME_SECURE = "__Host-eliss_oauth_state";
export const OAUTH_STATE_COOKIE_NAME_LOCAL = "eliss_oauth_state";
export const OAUTH_STATE_TTL_SECONDS = 600;
export const DEFAULT_SESSION_TTL_SECONDS = 28_800;

export interface SessionPayload {
  readonly accessToken: string;
  readonly expiresAt: number;
  readonly login: string;
  readonly userId: number;
}

export interface OAuthStatePayload {
  readonly state: string;
  readonly codeVerifier: string;
  readonly returnTo: string;
  readonly expiresAt: number;
}

export interface CookieConfig {
  readonly sessionName: string;
  readonly oauthStateName: string;
  readonly secure: boolean;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(encoded: string): Uint8Array | null {
  if (encoded.length === 0 || !/^[A-Za-z0-9_-]+$/.test(encoded)) {
    return null;
  }
  const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padding = (4 - (normalized.length % 4)) % 4;
  try {
    const binary = atob(normalized + "=".repeat(padding));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function parseSessionKeyBytes(raw: string): Uint8Array | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    const bytes = new Uint8Array(AES_256_KEY_BYTES);
    for (let i = 0; i < AES_256_KEY_BYTES; i++) {
      bytes[i] = Number.parseInt(trimmed.slice(i * 2, i * 2 + 2), 16);
    }
    return bytes;
  }
  const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    return null;
  }
  const padding = (4 - (normalized.length % 4)) % 4;
  try {
    const binary = atob(normalized.endsWith("=") ? normalized : normalized + "=".repeat(padding));
    if (binary.length !== AES_256_KEY_BYTES) {
      return null;
    }
    const bytes = new Uint8Array(AES_256_KEY_BYTES);
    for (let i = 0; i < AES_256_KEY_BYTES; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export async function importSessionKey(raw: string): Promise<CryptoKey | null> {
  const keyBytes = parseSessionKeyBytes(raw);
  if (keyBytes === null) {
    return null;
  }
  return crypto.subtle.importKey(
    "raw",
    keyBytes.buffer as ArrayBuffer,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptPayload(payload: unknown, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(AES_GCM_IV_BYTES));
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext),
  );
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.length);
  return `${TOKEN_VERSION_PREFIX}${toBase64Url(combined)}`;
}

async function decryptPayload(token: string, key: CryptoKey): Promise<unknown | null> {
  if (!token.startsWith(TOKEN_VERSION_PREFIX)) {
    return null;
  }
  const combined = fromBase64Url(token.slice(TOKEN_VERSION_PREFIX.length));
  if (combined === null || combined.byteLength < AES_GCM_IV_BYTES + AES_GCM_MIN_CIPHERTEXT_BYTES) {
    return null;
  }
  const iv = combined.subarray(0, AES_GCM_IV_BYTES);
  const ciphertext = combined.subarray(AES_GCM_IV_BYTES);
  try {
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(plaintext)) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function encryptSession(payload: SessionPayload, key: CryptoKey): Promise<string> {
  return encryptPayload(payload, key);
}

export async function decryptSession(
  token: string,
  key: CryptoKey,
  now = Date.now(),
): Promise<SessionPayload | null> {
  const raw = await decryptPayload(token, key);
  if (!isRecord(raw)) {
    return null;
  }
  const { accessToken, expiresAt, login, userId } = raw;
  if (
    typeof accessToken !== "string" ||
    accessToken.length === 0 ||
    typeof login !== "string" ||
    login.length === 0 ||
    typeof userId !== "number" ||
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    typeof expiresAt !== "number" ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= now
  ) {
    return null;
  }
  return { accessToken, expiresAt, login, userId };
}

export function encryptOAuthState(payload: OAuthStatePayload, key: CryptoKey): Promise<string> {
  return encryptPayload(payload, key);
}

export async function decryptOAuthState(
  token: string,
  key: CryptoKey,
  now = Date.now(),
): Promise<OAuthStatePayload | null> {
  const raw = await decryptPayload(token, key);
  if (!isRecord(raw)) {
    return null;
  }
  const { state, codeVerifier, returnTo, expiresAt } = raw;
  if (
    typeof state !== "string" ||
    state.length === 0 ||
    typeof codeVerifier !== "string" ||
    codeVerifier.length === 0 ||
    typeof returnTo !== "string" ||
    typeof expiresAt !== "number" ||
    !Number.isFinite(expiresAt) ||
    expiresAt <= now
  ) {
    return null;
  }
  const safeReturnTo = parseReturnTo(returnTo);
  if (safeReturnTo === null) {
    return null;
  }
  return { state, codeVerifier, returnTo: safeReturnTo, expiresAt };
}

export function generateRandomToken(byteLength = 32): string {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return toBase64Url(bytes);
}

export async function computePkceChallenge(codeVerifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
  return toBase64Url(new Uint8Array(digest));
}

export function timingSafeEqual(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export function parseReturnTo(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value === "") {
    return "/";
  }
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    hasControlCharacter(value)
  ) {
    return null;
  }
  try {
    const parsed = new URL(value, "https://eliss.invalid");
    if (parsed.origin !== "https://eliss.invalid" || !parsed.pathname.startsWith("/")) {
      return null;
    }
    return value;
  } catch {
    return null;
  }
}

export function isLocalHttpOrigin(url: URL): boolean {
  return url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
}

export function cookieConfigForUrl(url: URL): CookieConfig {
  if (isLocalHttpOrigin(url)) {
    return {
      sessionName: SESSION_COOKIE_NAME_LOCAL,
      oauthStateName: OAUTH_STATE_COOKIE_NAME_LOCAL,
      secure: false,
    };
  }
  return {
    sessionName: SESSION_COOKIE_NAME_SECURE,
    oauthStateName: OAUTH_STATE_COOKIE_NAME_SECURE,
    secure: true,
  };
}

export function serializeCookie(
  name: string,
  value: string,
  options: { readonly maxAge: number; readonly secure: boolean },
): string {
  const parts = [
    `${name}=${value}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${Math.max(0, Math.floor(options.maxAge))}`,
  ];
  if (options.maxAge <= 0) {
    parts.push("Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  }
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function parseCookieHeader(header: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) {
    return cookies;
  }
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const name = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();
    if (name.length > 0 && !cookies.has(name)) {
      cookies.set(name, value);
    }
  }
  return cookies;
}
