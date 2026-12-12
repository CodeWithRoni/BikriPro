const MAGIC = new TextEncoder().encode('BIKRIPRO-BACKUP-V1\n');
const SALT_SIZE = 16;
const IV_SIZE = 12;
const HEADER_SIZE = MAGIC.length + SALT_SIZE + IV_SIZE;
export const MIN_BACKUP_PASSWORD = 12;

function webCrypto() {
  if (!globalThis.crypto?.subtle) throw new Error('Encrypted backup requires a secure HTTPS connection.');
  return globalThis.crypto;
}

async function deriveKey(crypto, password, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function encryptBackup(blob, password) {
  if (password.trim().length < MIN_BACKUP_PASSWORD) throw new Error('Use at least 12 characters for the backup passphrase.');
  const crypto = webCrypto();
  const salt = crypto.getRandomValues(new Uint8Array(SALT_SIZE));
  const iv = crypto.getRandomValues(new Uint8Array(IV_SIZE));
  const header = new Uint8Array(HEADER_SIZE);
  header.set(MAGIC);
  header.set(salt, MAGIC.length);
  header.set(iv, MAGIC.length + SALT_SIZE);
  const key = await deriveKey(crypto, password, salt);
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: header }, key, await blob.arrayBuffer());
  return new Blob([header, encrypted], { type: 'application/octet-stream' });
}

export async function decryptBackup(blob, password) {
  const crypto = webCrypto();
  const header = new Uint8Array(await blob.slice(0, HEADER_SIZE).arrayBuffer());
  if (blob.size <= HEADER_SIZE + 16 || !MAGIC.every((byte, i) => header[i] === byte)) {
    throw new Error('This file is not a supported encrypted BikriPro backup.');
  }
  const salt = header.slice(MAGIC.length, MAGIC.length + SALT_SIZE);
  const iv = header.slice(MAGIC.length + SALT_SIZE);
  const key = await deriveKey(crypto, password, salt);
  try {
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: header }, key, await blob.slice(HEADER_SIZE).arrayBuffer());
    return new Blob([bytes], { type: 'application/json' });
  } catch {
    throw new Error('Wrong backup passphrase or damaged backup file.');
  }
}
