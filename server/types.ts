export type CloudProviderType =
  | 'local'
  | 'aws_s3'
  | 'google_drive'
  | 'mega'
  | 'onedrive'
  | 'box'
  | 'dropbox'
  | 'terabox'
  | 's3_compatible';

export type DestinationStatus = 'connected' | 'untested' | 'error';

export interface DestinationSecretFields {
  accessKeyId?: string;
  secretAccessKey?: string;
  oauthToken?: string;
  refreshToken?: string;
  apiPassword?: string;
  bucket?: string;
  region?: string;
  endpoint?: string;
  folderPath?: string;
  accountEmail?: string;
}

export interface StorageDestination {
  id: string;
  name: string;
  provider: CloudProviderType;
  status: DestinationStatus;
  lastTestedAt: string | null;
  lastTestMessage: string | null;
  createdAt: string;
  quotaUsedBytes: number;
  quotaLimitBytes: number | null;
  encryptedAtRest: boolean;
  config: DestinationSecretFields;
}

export interface MaskedStorageDestination {
  id: string;
  name: string;
  provider: CloudProviderType;
  status: DestinationStatus;
  lastTestedAt: string | null;
  lastTestMessage: string | null;
  createdAt: string;
  quotaUsedBytes: number;
  quotaLimitBytes: number | null;
  encryptedAtRest: boolean;
  publicConfig: {
    bucket?: string;
    region?: string;
    endpoint?: string;
    folderPath?: string;
    accountEmail?: string;
    hasSecretCredentials: boolean;
    maskedKeyPreview?: string;
  };
}

export type ScheduleFrequency = 'manual' | 'hourly' | 'every_6h' | 'daily' | 'weekly';

export type CameraBrand =
  | 'Nikon'
  | 'Sony'
  | 'DJI'
  | 'Panasonic'
  | 'Canon'
  | 'Fujifilm'
  | 'Estándar';

export type FolderCompressionLevel = 'gzip_max' | 'gzip_balanced' | 'store';

export interface PhotoItemMetadata {
  id: string;
  fileName: string;
  relativePath: string;
  extension: string;
  isRaw: boolean;
  cameraBrand: CameraBrand;
  cameraModel: string | null;
  originalSizeBytes: number;
  thumbnailFile: string; // Safe encrypted .bskt file inside DATA_DIR/thumbnails/
  thumbnailSizeBytes: number;
  thumbnailMime: 'image/jpeg' | 'image/webp';
  thumbnailWidth: number;
  thumbnailHeight: number;
  extractionMethod: 'embedded_raw_jpeg' | 'direct_image' | 'raw_header_fallback';
  sha256Original: string;
  addedAt: string;
}

export interface PhotoLibraryRecord {
  id: string;
  name: string;
  folderName: string;
  status: 'uploading' | 'sealed' | 'error';
  destinationIds: string[];
  compressionLevel: FolderCompressionLevel;
  thumbnailMaxKb: number;
  thumbnailTargetWidth: number;
  thumbnailFormat: 'jpeg' | 'webp';
  photoCount: number;
  rawCount: number;
  totalOriginalBytes: number;
  compressedArchiveBytes: number;
  totalThumbnailsBytes: number;
  spaceSavedPercent: number;
  packageFile: string | null; // Solid folder-level AES-256-GCM .bsk package
  ivHex: string | null;
  authTagHex: string | null;
  sha256Encrypted: string | null;
  verifiedAt: string | null;
  verificationStatus: 'verified' | 'unverified' | 'corrupted';
  photos: PhotoItemMetadata[];
  createdAt: string;
  sealedAt: string | null;
}

export interface BackupJob {
  id: string;
  name: string;
  jobType?: 'standard' | 'photo_library';
  sourceLabel: string;
  sourcePaths: string[];
  destinationIds: string[];
  schedule: ScheduleFrequency;
  scheduleTime: string; // HH:mm
  enabled: boolean;
  compression: boolean;
  folderCompression?: boolean;
  generateThumbnails?: boolean;
  thumbnailMaxKb?: number;
  encryptionAlgorithm: 'AES-256-GCM';
  retentionDays: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
  lastStatus: 'idle' | 'running' | 'success' | 'error';
  totalRuns: number;
  lastSizeBytes: number;
  createdAt: string;
}

export interface EncryptedSnapshot {
  id: string;
  jobId: string | null;
  jobName: string;
  fileName: string;
  originalName: string;
  mimeType: string;
  packageFile: string; // Safe filename inside DATA_DIR/packages/
  destinationIds: string[];
  originalSizeBytes: number;
  encryptedSizeBytes: number;
  compressionRatio: number;
  algorithm: 'AES-256-GCM';
  ivHex: string;
  authTagHex: string;
  sha256Original: string;
  sha256Encrypted: string;
  verifiedAt: string | null;
  verificationStatus: 'verified' | 'unverified' | 'corrupted';
  createdAt: string;
}

export interface DesktopSettings {
  minimizeToTray: boolean;
  launchAtStartup: boolean;
  nativeNotifications: boolean;
  notifyOnSuccess: boolean;
  notifyOnError: boolean;
  autoLockMinutes: number;
  bandwidthLimitMbps: number; // 0 = unlimited
  pauseOnBattery: boolean;
  verifyAfterBackup: boolean;
}

export type AuditSeverity = 'info' | 'success' | 'warning' | 'error';

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  category: 'auth' | 'backup' | 'crypto' | 'cloud' | 'desktop';
  action: string;
  details: string;
  severity: AuditSeverity;
}

export interface ActiveBackupRun {
  runId: string;
  jobId: string;
  jobName: string;
  stage:
    | 'scanning'
    | 'compressing'
    | 'encrypting'
    | 'writing'
    | 'syncing'
    | 'verifying'
    | 'completed'
    | 'failed';
  stageLabel: string;
  progress: number; // 0-100
  bytesProcessed: number;
  totalBytes: number;
  throughputMbps: number;
  startedAt: string;
  destinationNames: string[];
  error?: string;
}

export interface VaultData {
  version: 1;
  deviceName: string;
  ownerName: string;
  destinations: StorageDestination[];
  jobs: BackupJob[];
  snapshots: EncryptedSnapshot[];
  photoLibraries?: PhotoLibraryRecord[];
  desktopSettings: DesktopSettings;
  auditLogs: AuditLogEntry[];
}

export interface VaultAuthFile {
  version: 1;
  deviceName: string;
  ownerName: string;
  createdAt: string;
  kdf: {
    algorithm: 'scrypt';
    N: number;
    r: number;
    p: number;
    keyLen: number;
    saltHex: string;
  };
  passwordVerifierHex: string;
  wrappedDek: {
    ivHex: string;
    authTagHex: string;
    ciphertextHex: string;
  };
  recoveryKeyHashHex: string;
  recoveryWrappedDek: {
    saltHex: string;
    ivHex: string;
    authTagHex: string;
    ciphertextHex: string;
  };
}
