import crypto from 'node:crypto';
import zlib from 'node:zlib';

export const SCRYPT_PARAMS = {
  N: 16384,
  r: 8,
  p: 1,
  keyLen: 32,
} as const;

const BSK_MAGIC = Buffer.from('BSK1', 'ascii'); // 4-byte binary package header

export interface EncryptedEnvelope {
  ivHex: string;
  authTagHex: string;
  ciphertextHex: string;
}

export function deriveKeyScrypt(password: string, salt: Buffer): Buffer {
  return crypto.scryptSync(password, salt, SCRYPT_PARAMS.keyLen, {
    N: SCRYPT_PARAMS.N,
    r: SCRYPT_PARAMS.r,
    p: SCRYPT_PARAMS.p,
  });
}

export function computePasswordVerifier(derivedKey: Buffer): string {
  return crypto.createHmac('sha256', derivedKey).update('backsynck-auth-verifier-v1').digest('hex');
}

export function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function aes256GcmEncryptBuffer(plaintext: Buffer, key: Buffer, aad?: string): {
  iv: Buffer;
  authTag: Buffer;
  ciphertext: Buffer;
} {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte (256-bit) key');
  }
  const iv = crypto.randomBytes(12); // NIST-recommended 96-bit IV for GCM
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) {
    cipher.setAAD(Buffer.from(aad, 'utf8'));
  }
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return { iv, authTag, ciphertext };
}

export function aes256GcmDecryptBuffer(
  ciphertext: Buffer,
  key: Buffer,
  iv: Buffer,
  authTag: Buffer,
  aad?: string,
): Buffer {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM requires a 32-byte (256-bit) key');
  }
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  if (aad) {
    decipher.setAAD(Buffer.from(aad, 'utf8'));
  }
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

export function encryptEnvelope(plaintext: Buffer, key: Buffer, aad = 'backsynck-envelope'): EncryptedEnvelope {
  const { iv, authTag, ciphertext } = aes256GcmEncryptBuffer(plaintext, key, aad);
  return {
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    ciphertextHex: ciphertext.toString('hex'),
  };
}

export function decryptEnvelope(envelope: EncryptedEnvelope, key: Buffer, aad = 'backsynck-envelope'): Buffer {
  return aes256GcmDecryptBuffer(
    Buffer.from(envelope.ciphertextHex, 'hex'),
    key,
    Buffer.from(envelope.ivHex, 'hex'),
    Buffer.from(envelope.authTagHex, 'hex'),
    aad,
  );
}

export function sha256Hex(data: Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function generateRecoveryKey(): string {
  const raw = crypto.randomBytes(16).toString('hex').toUpperCase(); // 32 hex chars = 128-bit high-entropy key
  return raw.match(/.{1,4}/g)?.join('-') ?? raw;
}

/**
 * Binary .bsk encrypted backup package format:
 * [0..3]   Magic "BSK1" (4 bytes)
 * [4]      Flags: bit 0 = gzipped (1 byte)
 * [5..16]  IV (12 bytes)
 * [17..32] GCM Auth Tag (16 bytes)
 * [33..]   AES-256-GCM Ciphertext
 */
export function buildEncryptedBackupPackage(
  rawData: Buffer,
  dek: Buffer,
  compress = true,
  aad = 'backsynck-package-v1',
  gzipLevel = 6,
): {
  packageBuffer: Buffer;
  ivHex: string;
  authTagHex: string;
  sha256Original: string;
  sha256Encrypted: string;
  compressedBytes: number;
} {
  const sha256Original = sha256Hex(rawData);
  const payload = compress ? zlib.gzipSync(rawData, { level: Math.min(9, Math.max(1, gzipLevel)) }) : rawData;
  const { iv, authTag, ciphertext } = aes256GcmEncryptBuffer(payload, dek, aad);
  const flags = Buffer.from([compress ? 1 : 0]);
  const packageBuffer = Buffer.concat([BSK_MAGIC, flags, iv, authTag, ciphertext]);
  const sha256Encrypted = sha256Hex(packageBuffer);

  return {
    packageBuffer,
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    sha256Original,
    sha256Encrypted,
    compressedBytes: payload.length,
  };
}

export function unpackEncryptedBackupPackage(
  packageBuffer: Buffer,
  dek: Buffer,
  aad = 'backsynck-package-v1',
): {
  rawData: Buffer;
  ivHex: string;
  authTagHex: string;
  sha256Original: string;
  sha256Encrypted: string;
  wasCompressed: boolean;
} {
  if (packageBuffer.length < 33) {
    throw new Error('Archivo .bsk inválido o truncado');
  }
  const magic = packageBuffer.subarray(0, 4);
  if (!magic.equals(BSK_MAGIC)) {
    throw new Error('Cabecera criptográfica BSK1 no reconocida');
  }
  const flags = packageBuffer[4];
  const wasCompressed = (flags & 1) === 1;
  const iv = packageBuffer.subarray(5, 17);
  const authTag = packageBuffer.subarray(17, 33);
  const ciphertext = packageBuffer.subarray(33);

  const decryptedPayload = aes256GcmDecryptBuffer(ciphertext, dek, iv, authTag, aad);
  const rawData = wasCompressed ? zlib.gunzipSync(decryptedPayload) : decryptedPayload;

  return {
    rawData,
    ivHex: iv.toString('hex'),
    authTagHex: authTag.toString('hex'),
    sha256Original: sha256Hex(rawData),
    sha256Encrypted: sha256Hex(packageBuffer),
    wasCompressed,
  };
}

export function maskSecret(value?: string): string | undefined {
  if (!value || value.trim().length === 0) return undefined;
  const clean = value.trim();
  if (clean.length <= 6) return '••••••••';
  return `${clean.slice(0, 4)}••••••••${clean.slice(-3)}`;
}
