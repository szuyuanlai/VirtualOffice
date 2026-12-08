"use client";

/**
 * Browser-Native Client-Side End-to-End Encryption (E2EE) Utility
 * Uses Web Crypto API (`window.crypto.subtle`) with PBKDF2-SHA256 key derivation
 * and 256-bit AES-GCM authenticated encryption.
 *
 * SECURITY INVARIANT:
 * Derived AES keys are stored ONLY in the user's local browser `localStorage`
 * (`vo_e2ee_key_${workspaceId}`) and are NEVER transmitted to or persisted in Supabase.
 */

export const E2EE_PREFIX = "enc:v1:";
const PBKDF2_ITERATIONS = 120_000;
const KEY_STORAGE_PREFIX = "vo_e2ee_key_";

const keyMemoryCache = new Map<string, CryptoKey>();
const keySeedSignatureCache = new Map<string, string>();
const inFlightDerivations = new Map<string, Promise<CryptoKey | null>>();
const keyChangeListeners = new Set<(workspaceId: string) => void>();

function getSubtle(): SubtleCrypto | null {
  if (typeof window === "undefined") return null;
  return window.crypto?.subtle ?? null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isEncryptedPayload(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(E2EE_PREFIX);
}

export function getE2EEStorageKey(workspaceId: string): string {
  return `${KEY_STORAGE_PREFIX}${workspaceId}`;
}

export function hasWorkspaceE2EEKey(workspaceId: string): boolean {
  if (keyMemoryCache.has(workspaceId)) return true;
  if (typeof window === "undefined") return false;
  try {
    return Boolean(window.localStorage.getItem(getE2EEStorageKey(workspaceId)));
  } catch {
    return false;
  }
}

export function subscribeWorkspaceE2EEKeyChange(
  listener: (workspaceId: string) => void
): () => void {
  keyChangeListeners.add(listener);
  return () => {
    keyChangeListeners.delete(listener);
  };
}

function emitKeyChange(workspaceId: string) {
  keyChangeListeners.forEach((fn) => {
    try {
      fn(workspaceId);
    } catch {
      // Ignore subscriber errors
    }
  });
}

/**
 * Derives a deterministic 256-bit AES-GCM CryptoKey from the workspace's `join_password`
 * using `invite_code` as the PBKDF2 salt.
 */
export async function deriveWorkspaceKey(
  joinPassword: string,
  inviteCode: string
): Promise<CryptoKey> {
  const subtle = getSubtle();
  if (!subtle) {
    throw new Error("目前瀏覽器環境不支援 Web Crypto API（需使用 HTTPS 或 localhost）");
  }

  const normalizedPw = joinPassword.trim();
  const normalizedCode = inviteCode.trim().toUpperCase();
  if (!normalizedPw || !normalizedCode) {
    throw new Error("缺少公司代碼或加入密碼，無法衍生端對端加密金鑰");
  }

  const encoder = new TextEncoder();
  const baseKey = await subtle.importKey(
    "raw",
    encoder.encode(normalizedPw),
    "PBKDF2",
    false,
    ["deriveKey"]
  );

  const salt = encoder.encode(`VirtualOffice:E2EE:${normalizedCode}`);

  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}

export async function exportCryptoKeyToBase64(key: CryptoKey): Promise<string> {
  const subtle = getSubtle();
  if (!subtle) throw new Error("瀏覽器不支援 Web Crypto API");
  const raw = await subtle.exportKey("raw", key);
  return bytesToBase64(new Uint8Array(raw));
}

export async function importCryptoKeyFromBase64(
  rawBase64: string
): Promise<CryptoKey> {
  const subtle = getSubtle();
  if (!subtle) throw new Error("瀏覽器不支援 Web Crypto API");
  const rawBytes = base64ToBytes(rawBase64);
  return subtle.importKey(
    "raw",
    rawBytes,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}

/**
 * Derives the workspace E2EE key locally and saves ONLY the exported key string in `localStorage`.
 * Never transmits or persists the key on any server.
 */
export async function deriveAndSaveWorkspaceE2EEKey(
  workspaceId: string,
  joinPassword: string,
  inviteCode: string
): Promise<CryptoKey | null> {
  if (!workspaceId || !joinPassword.trim() || !inviteCode.trim()) return null;
  const subtle = getSubtle();
  if (!subtle) return null;

  const key = await deriveWorkspaceKey(joinPassword, inviteCode);
  const exported = await exportCryptoKeyToBase64(key);
  keyMemoryCache.set(workspaceId, key);
  keySeedSignatureCache.set(
    workspaceId,
    `${joinPassword.trim()}::${inviteCode.trim().toUpperCase()}`
  );

  try {
    window.localStorage.setItem(getE2EEStorageKey(workspaceId), exported);
  } catch {
    // Ignore private-browsing storage quota issues while keeping memory cache
  }
  emitKeyChange(workspaceId);
  return key;
}

/**
 * Fully automatic, silent background E2EE key provisioning for active workspace members.
 * Uses `join_password` (falling back to `workspaceId` if empty) + `invite_code` salt to derive
 * the deterministic 256-bit AES-GCM key locally, deduplicating concurrent calls and caching in `localStorage`.
 */
export async function ensureWorkspaceE2EEKey(
  workspaceId: string,
  joinPassword: string | null | undefined,
  inviteCode: string | null | undefined
): Promise<CryptoKey | null> {
  if (!workspaceId) return null;
  const subtle = getSubtle();
  if (!subtle) return null;

  const secretSeed = joinPassword?.trim() || workspaceId;
  const saltSeed = (inviteCode?.trim() || workspaceId).toUpperCase();
  const signature = `${secretSeed}::${saltSeed}`;

  const existing = keyMemoryCache.get(workspaceId);
  if (existing && keySeedSignatureCache.get(workspaceId) === signature) {
    return existing;
  }

  const inflightKey = `${workspaceId}::${signature}`;
  const pending = inFlightDerivations.get(inflightKey);
  if (pending) return pending;

  const task = (async () => {
    try {
      const key = await deriveWorkspaceKey(secretSeed, saltSeed);
      const exported = await exportCryptoKeyToBase64(key);
      const prevStored =
        typeof window !== "undefined"
          ? window.localStorage.getItem(getE2EEStorageKey(workspaceId))
          : null;

      keyMemoryCache.set(workspaceId, key);
      keySeedSignatureCache.set(workspaceId, signature);

      try {
        window.localStorage.setItem(getE2EEStorageKey(workspaceId), exported);
      } catch {
        // Ignore private-browsing storage quota errors
      }

      if (!existing || prevStored !== exported) {
        emitKeyChange(workspaceId);
      }
      return key;
    } catch {
      return loadWorkspaceE2EEKey(workspaceId);
    } finally {
      inFlightDerivations.delete(inflightKey);
    }
  })();

  inFlightDerivations.set(inflightKey, task);
  return task;
}

/**
 * Loads the locally cached AES-GCM CryptoKey for a workspace from `localStorage`.
 */
export async function loadWorkspaceE2EEKey(
  workspaceId: string
): Promise<CryptoKey | null> {
  if (!workspaceId) return null;
  const cached = keyMemoryCache.get(workspaceId);
  if (cached) return cached;
  if (typeof window === "undefined") return null;

  try {
    const rawBase64 = window.localStorage.getItem(
      getE2EEStorageKey(workspaceId)
    );
    if (!rawBase64) return null;
    const key = await importCryptoKeyFromBase64(rawBase64);
    keyMemoryCache.set(workspaceId, key);
    return key;
  } catch {
    return null;
  }
}

export function clearWorkspaceE2EEKey(workspaceId: string): void {
  keyMemoryCache.delete(workspaceId);
  keySeedSignatureCache.delete(workspaceId);
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(getE2EEStorageKey(workspaceId));
  } catch {
    // Ignore
  }
  emitKeyChange(workspaceId);
}

/**
 * Encrypts plaintext into `enc:v1:<iv_base64>:<ciphertext_base64>` using AES-GCM (256-bit).
 * If `key` is null or plaintext is empty, returns plaintext unchanged.
 */
export async function encryptText(
  plaintext: string,
  key: CryptoKey | null
): Promise<string> {
  if (!key || !plaintext) return plaintext;
  if (isEncryptedPayload(plaintext)) return plaintext;

  const subtle = getSubtle();
  if (!subtle) return plaintext;

  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuffer = await subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoded
  );

  const ivB64 = bytesToBase64(iv);
  const cipherB64 = bytesToBase64(new Uint8Array(cipherBuffer));
  return `${E2EE_PREFIX}${ivB64}:${cipherB64}`;
}

/**
 * Decrypts `enc:v1:<iv_base64>:<ciphertext_base64>` back to UTF-8 plaintext.
 * Legacy unencrypted rows (without `enc:v1:` prefix) pass through untouched.
 */
export async function decryptText(
  value: string,
  key: CryptoKey | null
): Promise<string> {
  if (!value || !isEncryptedPayload(value)) return value;
  if (!key) {
    return "🔒 [正在初始化端對端解密金鑰...]";
  }

  const subtle = getSubtle();
  if (!subtle) return value;

  try {
    const body = value.slice(E2EE_PREFIX.length);
    const sepIdx = body.indexOf(":");
    if (sepIdx <= 0) return value;

    const ivB64 = body.slice(0, sepIdx);
    const cipherB64 = body.slice(sepIdx + 1);
    const iv = base64ToBytes(ivB64);
    const cipherBytes = base64ToBytes(cipherB64);

    const plainBuffer = await subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      cipherBytes
    );
    return new TextDecoder().decode(plainBuffer);
  } catch {
    return "🔒 [無法解密此歷史加密訊息]";
  }
}

/**
 * Convenience helpers operating directly on a workspaceId.
 */
export async function encryptForWorkspace(
  workspaceId: string,
  plaintext: string
): Promise<string> {
  const key = await loadWorkspaceE2EEKey(workspaceId);
  return encryptText(plaintext, key);
}

export async function decryptForWorkspace(
  workspaceId: string,
  value: string
): Promise<string> {
  if (!isEncryptedPayload(value)) return value;
  const key = await loadWorkspaceE2EEKey(workspaceId);
  return decryptText(value, key);
}
