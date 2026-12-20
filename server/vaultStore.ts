import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  computePasswordVerifier,
  decryptEnvelope,
  deriveKeyScrypt,
  encryptEnvelope,
  generateRecoveryKey,
  maskSecret,
  SCRYPT_PARAMS,
  timingSafeHexEqual,
} from './crypto.ts';
import type {
  AuditLogEntry,
  AuditSeverity,
  BackupJob,
  DesktopSettings,
  MaskedStorageDestination,
  StorageDestination,
  VaultAuthFile,
  VaultData,
} from './types.ts';

const ROOT_DATA_DIR = path.resolve(
  process.env.BACKSYNCK_DATA_DIR && process.env.BACKSYNCK_DATA_DIR.trim() !== ''
    ? process.env.BACKSYNCK_DATA_DIR
    : path.join(process.cwd(), 'data'),
);

export const PACKAGES_DIR = path.join(ROOT_DATA_DIR, 'packages');
export const THUMBNAILS_DIR = path.join(ROOT_DATA_DIR, 'thumbnails');
export const STAGING_DIR = path.join(ROOT_DATA_DIR, 'staging');
const AUTH_FILE_PATH = path.join(ROOT_DATA_DIR, 'vault-auth.json');
const VAULT_FILE_PATH = path.join(ROOT_DATA_DIR, 'vault.enc');

function ensureDataDirs(): void {
  fs.mkdirSync(ROOT_DATA_DIR, { recursive: true });
  fs.mkdirSync(PACKAGES_DIR, { recursive: true });
  fs.mkdirSync(THUMBNAILS_DIR, { recursive: true });
  fs.mkdirSync(STAGING_DIR, { recursive: true });
}

function resolveConfinedPath(baseDir: string, fileName: string): string {
  ensureDataDirs();
  const baseName = path.basename(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!baseName || baseName === '.' || baseName === '..') {
    throw new Error('Nombre de archivo inválido');
  }
  const resolved = path.resolve(baseDir, baseName);
  const normalizedBase = path.resolve(baseDir) + path.sep;
  if (!resolved.startsWith(normalizedBase)) {
    throw new Error('Ruta fuera del directorio confinado');
  }
  return resolved;
}

export function resolveSafePackagePath(fileName: string): string {
  return resolveConfinedPath(PACKAGES_DIR, fileName);
}

export function resolveSafeThumbnailPath(fileName: string): string {
  return resolveConfinedPath(THUMBNAILS_DIR, fileName);
}

export function resolveSafeStagingPath(fileName: string): string {
  return resolveConfinedPath(STAGING_DIR, fileName);
}

export function getDefaultDesktopSettings(): DesktopSettings {
  return {
    minimizeToTray: true,
    launchAtStartup: true,
    nativeNotifications: true,
    notifyOnSuccess: true,
    notifyOnError: true,
    autoLockMinutes: 15,
    bandwidthLimitMbps: 0,
    pauseOnBattery: true,
    verifyAfterBackup: true,
  };
}

export function computeNextRunIso(frequency: BackupJob['schedule'], timeHHmm: string): string | null {
  if (frequency === 'manual') return null;
  const now = new Date();
  const [hStr, mStr] = (timeHHmm || '02:00').split(':');
  const h = Number.isFinite(Number(hStr)) ? Math.min(23, Math.max(0, Number(hStr))) : 2;
  const m = Number.isFinite(Number(mStr)) ? Math.min(59, Math.max(0, Number(mStr))) : 0;

  if (frequency === 'hourly') {
    const next = new Date(now.getTime() + 60 * 60 * 1000);
    next.setMinutes(m, 0, 0);
    if (next <= now) next.setHours(next.getHours() + 1);
    return next.toISOString();
  }
  if (frequency === 'every_6h') {
    return new Date(now.getTime() + 6 * 60 * 60 * 1000).toISOString();
  }
  if (frequency === 'daily') {
    const next = new Date(now);
    next.setHours(h, m, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    return next.toISOString();
  }
  const next = new Date(now);
  next.setHours(h, m, 0, 0);
  next.setDate(next.getDate() + 7);
  return next.toISOString();
}

function createInitialVaultData(deviceName: string, ownerName: string): VaultData {
  const now = new Date().toISOString();
  const localDestId = 'dest-local-primary';
  return {
    version: 1,
    deviceName,
    ownerName,
    destinations: [
      {
        id: localDestId,
        name: 'Bóveda Local del Dispositivo',
        provider: 'local',
        status: 'connected',
        lastTestedAt: now,
        lastTestMessage: 'Directorio local cifrado AES-256-GCM operativo',
        createdAt: now,
        quotaUsedBytes: 0,
        quotaLimitBytes: 50 * 1024 * 1024 * 1024, // 50 GB local quota reference
        encryptedAtRest: true,
        config: {
          folderPath: './data/packages',
        },
      },
    ],
    jobs: [
      {
        id: 'job-docs-daily',
        name: 'Documentos de Trabajo y Proyectos',
        sourceLabel: 'C:\\Users\\Documentos\\Proyectos',
        sourcePaths: ['C:\\Users\\Documentos\\Proyectos', 'C:\\Users\\Documentos\\Contratos'],
        destinationIds: [localDestId],
        schedule: 'daily',
        scheduleTime: '22:00',
        enabled: true,
        compression: true,
        encryptionAlgorithm: 'AES-256-GCM',
        retentionDays: 30,
        lastRunAt: null,
        nextRunAt: computeNextRunIso('daily', '22:00'),
        lastStatus: 'idle',
        totalRuns: 0,
        lastSizeBytes: 0,
        createdAt: now,
      },
      {
        id: 'job-config-hourly',
        name: 'Configuraciones y Bases Locales',
        sourceLabel: 'C:\\Users\\AppData\\BackSynck-Staging',
        sourcePaths: ['C:\\Users\\AppData\\Local\\Configs'],
        destinationIds: [localDestId],
        schedule: 'every_6h',
        scheduleTime: '03:00',
        enabled: true,
        compression: true,
        encryptionAlgorithm: 'AES-256-GCM',
        retentionDays: 14,
        lastRunAt: null,
        nextRunAt: computeNextRunIso('every_6h', '03:00'),
        lastStatus: 'idle',
        totalRuns: 0,
        lastSizeBytes: 0,
        createdAt: now,
      },
      {
        id: 'job-photos-raw-weekly',
        name: 'Biblioteca Fotografía RAW (Nikon / Sony / DJI / Panasonic)',
        jobType: 'photo_library',
        sourceLabel: 'D:\\Fotografia\\Sesiones-RAW',
        sourcePaths: ['D:\\Fotografia\\Nikon-NEF', 'D:\\Fotografia\\Sony-ARW', 'D:\\Fotografia\\DJI-DNG'],
        destinationIds: [localDestId],
        schedule: 'weekly',
        scheduleTime: '01:30',
        enabled: true,
        compression: true,
        folderCompression: true,
        generateThumbnails: true,
        thumbnailMaxKb: 100,
        encryptionAlgorithm: 'AES-256-GCM',
        retentionDays: 90,
        lastRunAt: null,
        nextRunAt: computeNextRunIso('weekly', '01:30'),
        lastStatus: 'idle',
        totalRuns: 0,
        lastSizeBytes: 0,
        createdAt: now,
      },
    ],
    snapshots: [],
    photoLibraries: [],
    desktopSettings: getDefaultDesktopSettings(),
    auditLogs: [
      {
        id: crypto.randomUUID(),
        timestamp: now,
        category: 'auth',
        action: 'Bóveda local inicializada',
        details: `Clave maestra derivada con scrypt y cifrado de sobre AES-256-GCM activado en ${deviceName}.`,
        severity: 'success',
      },
    ],
  };
}

export function hasLocalVault(): boolean {
  return fs.existsSync(AUTH_FILE_PATH) && fs.existsSync(VAULT_FILE_PATH);
}

export function hasEnvMasterPasscode(): boolean {
  return Boolean(process.env.BACKSYNCK_MASTER_PASSCODE && process.env.BACKSYNCK_MASTER_PASSCODE.trim().length >= 8);
}

export function getAuthMeta(): {
  initialized: boolean;
  envPasscodeConfigured: boolean;
  deviceName: string | null;
  ownerName: string | null;
} {
  if (!hasLocalVault()) {
    return {
      initialized: false,
      envPasscodeConfigured: hasEnvMasterPasscode(),
      deviceName: null,
      ownerName: null,
    };
  }
  const auth = JSON.parse(fs.readFileSync(AUTH_FILE_PATH, 'utf8')) as VaultAuthFile;
  return {
    initialized: true,
    envPasscodeConfigured: hasEnvMasterPasscode(),
    deviceName: auth.deviceName,
    ownerName: auth.ownerName,
  };
}

export function initializeLocalVault(params: {
  deviceName: string;
  ownerName: string;
  password: string;
}): { dek: Buffer; vault: VaultData; recoveryKey: string } {
  ensureDataDirs();
  if (hasLocalVault()) {
    throw new Error('La bóveda local ya ha sido inicializada.');
  }

  const salt = crypto.randomBytes(32);
  const kek = deriveKeyScrypt(params.password, salt);
  const passwordVerifierHex = computePasswordVerifier(kek);

  const dek = crypto.randomBytes(32); // 256-bit Data Encryption Key
  const wrappedDek = encryptEnvelope(dek, kek, 'backsynck-dek-wrap-v1');

  const recoveryKey = generateRecoveryKey();
  const recoverySalt = crypto.randomBytes(32);
  const recoveryKek = deriveKeyScrypt(recoveryKey, recoverySalt);
  const recoveryWrappedDek = encryptEnvelope(dek, recoveryKek, 'backsynck-recovery-wrap-v1');
  const recoveryKeyHashHex = computePasswordVerifier(recoveryKek);

  const authFile: VaultAuthFile = {
    version: 1,
    deviceName: params.deviceName,
    ownerName: params.ownerName,
    createdAt: new Date().toISOString(),
    kdf: {
      algorithm: 'scrypt',
      N: SCRYPT_PARAMS.N,
      r: SCRYPT_PARAMS.r,
      p: SCRYPT_PARAMS.p,
      keyLen: SCRYPT_PARAMS.keyLen,
      saltHex: salt.toString('hex'),
    },
    passwordVerifierHex,
    wrappedDek,
    recoveryKeyHashHex,
    recoveryWrappedDek: {
      saltHex: recoverySalt.toString('hex'),
      ...recoveryWrappedDek,
    },
  };

  const initialVault = createInitialVaultData(params.deviceName, params.ownerName);
  fs.writeFileSync(AUTH_FILE_PATH, JSON.stringify(authFile, null, 2), { mode: 0o600 });
  saveEncryptedVault(initialVault, dek);

  kek.fill(0);
  recoveryKek.fill(0);

  return { dek, vault: initialVault, recoveryKey };
}

export function unlockLocalVault(password: string): { dek: Buffer; vault: VaultData } | null {
  ensureDataDirs();

  // If BACKSYNCK_MASTER_PASSCODE is configured in env and vault isn't initialized yet, bootstrap using env passcode
  const envPass = process.env.BACKSYNCK_MASTER_PASSCODE?.trim();
  if (!hasLocalVault() && envPass && envPass.length >= 8) {
    const a = crypto.createHash('sha256').update(password).digest();
    const b = crypto.createHash('sha256').update(envPass).digest();
    if (!crypto.timingSafeEqual(a, b)) {
      return null;
    }
    const { dek, vault } = initializeLocalVault({
      deviceName: 'Estación Windows Local',
      ownerName: 'Administrador',
      password: envPass,
    });
    return { dek, vault };
  }

  if (!hasLocalVault()) {
    return null;
  }

  const auth = JSON.parse(fs.readFileSync(AUTH_FILE_PATH, 'utf8')) as VaultAuthFile;
  const salt = Buffer.from(auth.kdf.saltHex, 'hex');
  const kek = deriveKeyScrypt(password, salt);
  const candidateVerifier = computePasswordVerifier(kek);

  const passwordValid = timingSafeHexEqual(candidateVerifier, auth.passwordVerifierHex);
  if (!passwordValid) {
    kek.fill(0);
    // Also support recovery key unlock if user pastes their formatted 32-char recovery key
    const recoverySalt = Buffer.from(auth.recoveryWrappedDek.saltHex, 'hex');
    const recoveryKek = deriveKeyScrypt(password.trim().toUpperCase(), recoverySalt);
    const recoveryCandidate = computePasswordVerifier(recoveryKek);
    if (!timingSafeHexEqual(recoveryCandidate, auth.recoveryKeyHashHex)) {
      recoveryKek.fill(0);
      return null;
    }
    const dek = decryptEnvelope(auth.recoveryWrappedDek, recoveryKek, 'backsynck-recovery-wrap-v1');
    recoveryKek.fill(0);
    const vault = loadEncryptedVault(dek);
    return { dek, vault };
  }

  const dek = decryptEnvelope(auth.wrappedDek, kek, 'backsynck-dek-wrap-v1');
  kek.fill(0);
  const vault = loadEncryptedVault(dek);
  return { dek, vault };
}

export function rotateMasterPassword(currentPassword: string, newPassword: string): boolean {
  if (!hasLocalVault()) return false;
  const unlocked = unlockLocalVault(currentPassword);
  if (!unlocked) return false;

  const { dek } = unlocked;
  const auth = JSON.parse(fs.readFileSync(AUTH_FILE_PATH, 'utf8')) as VaultAuthFile;
  const newSalt = crypto.randomBytes(32);
  const newKek = deriveKeyScrypt(newPassword, newSalt);
  const newVerifier = computePasswordVerifier(newKek);
  const newWrappedDek = encryptEnvelope(dek, newKek, 'backsynck-dek-wrap-v1');

  auth.kdf.saltHex = newSalt.toString('hex');
  auth.passwordVerifierHex = newVerifier;
  auth.wrappedDek = newWrappedDek;

  fs.writeFileSync(AUTH_FILE_PATH, JSON.stringify(auth, null, 2), { mode: 0o600 });
  newKek.fill(0);
  dek.fill(0);
  return true;
}

export function loadEncryptedVault(dek: Buffer): VaultData {
  const raw = JSON.parse(fs.readFileSync(VAULT_FILE_PATH, 'utf8'));
  const plaintext = decryptEnvelope(raw, dek, 'backsynck-vault-data-v1');
  const parsed = JSON.parse(plaintext.toString('utf8')) as VaultData;
  if (!Array.isArray(parsed.photoLibraries)) {
    parsed.photoLibraries = [];
  }
  return parsed;
}

export function saveEncryptedVault(vault: VaultData, dek: Buffer): void {
  ensureDataDirs();
  const payload = Buffer.from(JSON.stringify(vault), 'utf8');
  const envelope = encryptEnvelope(payload, dek, 'backsynck-vault-data-v1');
  const tempPath = `${VAULT_FILE_PATH}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(envelope), { mode: 0o600 });
  fs.renameSync(tempPath, VAULT_FILE_PATH);
}

export function appendAuditLog(
  vault: VaultData,
  category: AuditLogEntry['category'],
  action: string,
  details: string,
  severity: AuditSeverity = 'info',
): AuditLogEntry {
  const entry: AuditLogEntry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    category,
    action,
    details,
    severity,
  };
  vault.auditLogs = [entry, ...vault.auditLogs].slice(0, 250);
  return entry;
}

export function maskDestination(dest: StorageDestination): MaskedStorageDestination {
  const hasSecret = Boolean(
    dest.config.secretAccessKey ||
      dest.config.oauthToken ||
      dest.config.refreshToken ||
      dest.config.apiPassword ||
      dest.config.accessKeyId,
  );
  const preview =
    maskSecret(dest.config.accessKeyId) ||
    maskSecret(dest.config.oauthToken) ||
    maskSecret(dest.config.apiPassword) ||
    maskSecret(dest.config.secretAccessKey);

  return {
    id: dest.id,
    name: dest.name,
    provider: dest.provider,
    status: dest.status,
    lastTestedAt: dest.lastTestedAt,
    lastTestMessage: dest.lastTestMessage,
    createdAt: dest.createdAt,
    quotaUsedBytes: dest.quotaUsedBytes,
    quotaLimitBytes: dest.quotaLimitBytes,
    encryptedAtRest: dest.encryptedAtRest,
    publicConfig: {
      bucket: dest.config.bucket,
      region: dest.config.region,
      endpoint: dest.config.endpoint,
      folderPath: dest.config.folderPath,
      accountEmail: dest.config.accountEmail,
      hasSecretCredentials: hasSecret,
      maskedKeyPreview: preview,
    },
  };
}
