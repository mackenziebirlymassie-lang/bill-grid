/**
 * BILL-GRID v1.1.0 — WebCrypto AES-256-GCM Backup Encryption
 * Works identically in browser and Node 26+ via globalThis.crypto.subtle.
 */

const PBKDF2_ITERATIONS = 100000;

function uint8ToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToUint8(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(passphrase, salt, usage, iterations = PBKDF2_ITERATIONS) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto is unavailable in this environment.');
  const safeIters = Math.min(1000000, Math.max(10000, Math.trunc(Number(iterations) || PBKDF2_ITERATIONS)));
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: safeIters, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage]
  );
}

export function isEncryptedEnvelope(obj) {
  return Boolean(obj && obj.billGridEncrypted === true && typeof obj.ciphertextB64 === 'string');
}

export async function encryptWorkspacePayload(workspace, passphrase) {
  if (!passphrase) throw new Error('Passphrase is required for encryption.');
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, 'encrypt');
  const encoded = new TextEncoder().encode(JSON.stringify(workspace));
  const cipherBuf = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  return {
    billGridEncrypted: true,
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    saltB64: uint8ToBase64(salt),
    ivB64: uint8ToBase64(iv),
    ciphertextB64: uint8ToBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptWorkspacePayload(envelope, passphrase) {
  if (!isEncryptedEnvelope(envelope)) throw new Error('Not a valid encrypted BILL-GRID backup.');
  if (!passphrase) throw new Error('Passphrase is required to decrypt this backup.');
  try {
    const salt = base64ToUint8(envelope.saltB64);
    const iv = base64ToUint8(envelope.ivB64);
    const ciphertext = base64ToUint8(envelope.ciphertextB64);
    const key = await deriveAesKey(passphrase, salt, 'decrypt', envelope.iterations);
    const plainBuf = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    return JSON.parse(new TextDecoder().decode(plainBuf));
  } catch {
    throw new Error('Incorrect passphrase or corrupted encrypted backup.');
  }
}
