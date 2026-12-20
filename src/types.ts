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
  thumbnailFile: string;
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
  packageFile: string | null;
  ivHex: string | null;
  authTagHex: string | null;
  sha256Encrypted: string | null;
  verifiedAt: string | null;
  verificationStatus: 'verified' | 'unverified' | 'corrupted';
  photos: PhotoItemMetadata[];
  createdAt: string;
  sealedAt: string | null;
}

export interface ThumbnailPreviewResult {
  fileName: string;
  originalSizeBytes: number;
  thumbnailSizeBytes: number;
  reductionPercent: number;
  width: number;
  height: number;
  mimeType: 'image/jpeg' | 'image/webp';
  extractionMethod: 'embedded_raw_jpeg' | 'direct_image' | 'raw_header_fallback';
  cameraBrand: CameraBrand;
  cameraModel: string | null;
  isRaw: boolean;
  extension: string;
  elapsedMs: number;
  previewDataUrl: string;
}

export interface BackupJob {
  id: string;
  name: string;
  jobType?: 'standard' | 'photo_library';
  sourceLabel: string;
  sourcePaths: string[];
  destinationIds: string[];
  schedule: ScheduleFrequency;
  scheduleTime: string;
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
  packageFile: string;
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
  bandwidthLimitMbps: number;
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
  progress: number;
  bytesProcessed: number;
  totalBytes: number;
  throughputMbps: number;
  startedAt: string;
  destinationNames: string[];
  error?: string;
}

export interface ThroughputPoint {
  time: string;
  mbps: number;
  encryptedKb: number;
}

export interface DashboardSummary {
  totalEncryptedBytes: number;
  totalOriginalBytes: number;
  snapshotCount: number;
  verifiedCount: number;
  activeJobsCount: number;
  connectedDestinationsCount: number;
  photoLibrariesCount: number;
  totalPhotosCount: number;
  totalRawPhotosCount: number;
  totalThumbnailsBytes: number;
  encryptionStandard: string;
  kdfStandard: string;
}

export interface BackSynckState {
  deviceName: string;
  ownerName: string;
  destinations: MaskedStorageDestination[];
  jobs: BackupJob[];
  snapshots: EncryptedSnapshot[];
  photoLibraries: PhotoLibraryRecord[];
  desktopSettings: DesktopSettings;
  auditLogs: AuditLogEntry[];
  activeRuns: ActiveBackupRun[];
  throughputHistory: ThroughputPoint[];
  summary: DashboardSummary;
}

export interface AuthMeta {
  initialized: boolean;
  envPasscodeConfigured: boolean;
  deviceName: string | null;
  ownerName: string | null;
}

export type NavSection =
  | 'dashboard'
  | 'photos'
  | 'jobs'
  | 'destinations'
  | 'vault'
  | 'desktop'
  | 'audit';

export interface ProviderMeta {
  id: CloudProviderType;
  label: string;
  protocol: string;
  description: string;
  accentText: string;
}

export const CLOUD_PROVIDERS: ProviderMeta[] = [
  {
    id: 'local',
    label: 'Disco Local / NAS / USB',
    protocol: 'Sistema de archivos local',
    description: 'Unidad local, disco externo USB o recurso de red SMB/NAS.',
    accentText: 'text-slate-700 dark:text-slate-300',
  },
  {
    id: 'aws_s3',
    label: 'Amazon S3',
    protocol: 'AWS Signature v4 · TLS',
    description: 'Almacenamiento de objetos en buckets AWS con cifrado previo al envío.',
    accentText: 'text-amber-700 dark:text-amber-400',
  },
  {
    id: 'google_drive',
    label: 'Google Drive',
    protocol: 'REST API v3 · OAuth 2.0',
    description: 'Sincronización de paquetes cifrados .bsk en carpetas dedicadas de Drive.',
    accentText: 'text-blue-700 dark:text-blue-400',
  },
  {
    id: 'mega',
    label: 'MEGA',
    protocol: 'API E2E · Zero-Knowledge',
    description: 'Doble capa de cifrado local AES-256-GCM sobre almacenamiento MEGA.',
    accentText: 'text-red-700 dark:text-red-400',
  },
  {
    id: 'onedrive',
    label: 'Microsoft OneDrive',
    protocol: 'Microsoft Graph API',
    description: 'Integración con cuentas personales y OneDrive for Business.',
    accentText: 'text-sky-700 dark:text-sky-400',
  },
  {
    id: 'dropbox',
    label: 'Dropbox',
    protocol: 'Dropbox API v2',
    description: 'Cargas por bloques cifrados con historial de versiones en Dropbox.',
    accentText: 'text-indigo-700 dark:text-indigo-400',
  },
  {
    id: 'box',
    label: 'Box',
    protocol: 'Box Content API',
    description: 'Respaldo empresarial compatible con políticas de retención en Box.',
    accentText: 'text-blue-700 dark:text-blue-400',
  },
  {
    id: 'terabox',
    label: 'TeraBox',
    protocol: 'Open Storage API',
    description: 'Almacenamiento masivo económico protegido con cifrado local previo.',
    accentText: 'text-teal-700 dark:text-teal-400',
  },
  {
    id: 's3_compatible',
    label: 'S3 Compatible (B2 / Wasabi / MinIO)',
    protocol: 'S3 API · HTTPS',
    description: 'Cualquier proveedor compatible con el protocolo S3 y punto de conexión TLS.',
    accentText: 'text-slate-700 dark:text-slate-300',
  },
];

export const SCHEDULE_LABELS: Record<ScheduleFrequency, string> = {
  manual: 'Manual',
  hourly: 'Cada hora',
  every_6h: 'Cada 6 horas',
  daily: 'Diario',
  weekly: 'Semanal',
};

export function getProviderLabel(provider: CloudProviderType): string {
  return CLOUD_PROVIDERS.find((p) => p.id === provider)?.label ?? provider;
}

declare global {
  interface Window {
    backsynckDesktop?: {
      isElectron: boolean;
      platform: string;
      notify: (title: string, body: string) => Promise<{ delivered: boolean }>;
      syncPreferences: (prefs: {
        minimizeToTray?: boolean;
        launchAtStartup?: boolean;
        statusLabel?: string;
      }) => Promise<{ ok: boolean }>;
      selectFolder: () => Promise<{ canceled: boolean; paths: string[] }>;
      onTrayAction: (callback: (action: string) => void) => () => void;
    };
  }
}
