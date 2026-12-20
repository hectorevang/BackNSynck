import type {
  ActiveBackupRun,
  AuditLogEntry,
  AuthMeta,
  BackSynckState,
  BackupJob,
  CloudProviderType,
  DesktopSettings,
  EncryptedSnapshot,
  FolderCompressionLevel,
  MaskedStorageDestination,
  PhotoItemMetadata,
  PhotoLibraryRecord,
  ScheduleFrequency,
  ThumbnailPreviewResult,
} from '../types.ts';

async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
  } = {},
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(path, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  if (!res.ok) {
    let message = `Error ${res.status}`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data.error) message = data.error;
    } catch {
      // Ignore parse error
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return (await res.json()) as T;
}

export const api = {
  getAuthStatus: () => apiRequest<AuthMeta>('/api/auth/status'),

  setupVault: (payload: { deviceName: string; ownerName: string; password: string }) =>
    apiRequest<{ token: string; recoveryKey: string; state: BackSynckState }>('/api/auth/setup', {
      method: 'POST',
      body: payload,
    }),

  login: (password: string) =>
    apiRequest<{ token: string; state: BackSynckState }>('/api/auth/login', {
      method: 'POST',
      body: { password },
    }),

  logout: (token: string) =>
    apiRequest<{ ok: boolean }>('/api/auth/logout', { method: 'POST', token }),

  changePassword: (token: string, currentPassword: string, newPassword: string) =>
    apiRequest<{ ok: boolean; audit: AuditLogEntry }>('/api/auth/change-password', {
      method: 'POST',
      token,
      body: { currentPassword, newPassword },
    }),

  getSseTicket: (token: string) =>
    apiRequest<{ ticket: string }>('/api/auth/sse-ticket', { method: 'POST', token }),

  getState: (token: string) => apiRequest<BackSynckState>('/api/state', { token }),

  createDestination: (
    token: string,
    payload: {
      name: string;
      provider: CloudProviderType;
      quotaLimitGb?: number;
      config: Record<string, string | undefined>;
    },
  ) =>
    apiRequest<{ destination: MaskedStorageDestination; audit: AuditLogEntry }>('/api/destinations', {
      method: 'POST',
      token,
      body: payload,
    }),

  testDestination: (token: string, id: string) =>
    apiRequest<{ ok: boolean; destination: MaskedStorageDestination; audit: AuditLogEntry }>(
      `/api/destinations/${encodeURIComponent(id)}/test`,
      { method: 'POST', token },
    ),

  deleteDestination: (token: string, id: string) =>
    apiRequest<{ ok: boolean; audit: AuditLogEntry }>(
      `/api/destinations/${encodeURIComponent(id)}`,
      { method: 'DELETE', token },
    ),

  createJob: (
    token: string,
    payload: {
      name: string;
      jobType?: 'standard' | 'photo_library';
      sourceLabel: string;
      sourcePaths: string[];
      destinationIds: string[];
      schedule: ScheduleFrequency;
      scheduleTime: string;
      compression: boolean;
      folderCompression?: boolean;
      generateThumbnails?: boolean;
      thumbnailMaxKb?: number;
      retentionDays: number;
    },
  ) =>
    apiRequest<{ job: BackupJob; audit: AuditLogEntry }>('/api/jobs', {
      method: 'POST',
      token,
      body: payload,
    }),

  toggleJob: (token: string, id: string) =>
    apiRequest<{ job: BackupJob; audit: AuditLogEntry }>(
      `/api/jobs/${encodeURIComponent(id)}/toggle`,
      { method: 'POST', token },
    ),

  runJob: (token: string, id: string) =>
    apiRequest<{ run: ActiveBackupRun }>(`/api/jobs/${encodeURIComponent(id)}/run`, {
      method: 'POST',
      token,
    }),

  deleteJob: (token: string, id: string) =>
    apiRequest<{ ok: boolean; audit: AuditLogEntry }>(`/api/jobs/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      token,
    }),

  encryptUpload: (
    token: string,
    payload: {
      fileName: string;
      mimeType: string;
      contentBase64: string;
      destinationIds: string[];
      compress: boolean;
    },
  ) =>
    apiRequest<{ snapshot: EncryptedSnapshot }>('/api/vault/encrypt-upload', {
      method: 'POST',
      token,
      body: payload,
    }),

  verifySnapshot: (token: string, id: string) =>
    apiRequest<{ valid: boolean; snapshot: EncryptedSnapshot; message: string }>(
      `/api/vault/snapshots/${encodeURIComponent(id)}/verify`,
      { method: 'POST', token },
    ),

  deleteSnapshot: (token: string, id: string) =>
    apiRequest<{ ok: boolean; audit: AuditLogEntry }>(
      `/api/vault/snapshots/${encodeURIComponent(id)}`,
      { method: 'DELETE', token },
    ),

  downloadDecryptedSnapshot: async (token: string, snapshot: EncryptedSnapshot): Promise<void> => {
    const res = await fetch(`/api/vault/snapshots/${encodeURIComponent(snapshot.id)}/download`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      let msg = 'No se pudo descifrar y descargar el archivo.';
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) msg = data.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = snapshot.originalName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  updateDesktopSettings: (token: string, settings: Partial<DesktopSettings>) =>
    apiRequest<{ desktopSettings: DesktopSettings; audit: AuditLogEntry }>('/api/desktop/settings', {
      method: 'PUT',
      token,
      body: settings,
    }),

  // ── Photo Libraries & RAW Thumbnail Generator ──────────────────────────────
  generateThumbnailPreview: async (
    token: string,
    file: File,
    opts: { maxKb: number; targetWidth: number; format: 'jpeg' | 'webp' },
  ): Promise<ThumbnailPreviewResult> => {
    const res = await fetch('/api/photos/thumbnail-preview', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
        'X-Max-Kb': String(opts.maxKb),
        'X-Target-Width': String(opts.targetWidth),
        'X-Format': opts.format,
      },
      body: file,
    });
    if (!res.ok) {
      let msg = `Error ${res.status}`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) msg = data.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    return (await res.json()) as ThumbnailPreviewResult;
  },

  createPhotoLibrary: (
    token: string,
    payload: {
      name: string;
      folderName: string;
      destinationIds: string[];
      compressionLevel: FolderCompressionLevel;
      thumbnailMaxKb: number;
      thumbnailTargetWidth: number;
      thumbnailFormat: 'jpeg' | 'webp';
    },
  ) =>
    apiRequest<{ library: PhotoLibraryRecord }>('/api/photos/libraries', {
      method: 'POST',
      token,
      body: payload,
    }),

  uploadPhotoToLibrary: async (
    token: string,
    libraryId: string,
    file: File,
    relativePath: string,
  ): Promise<{ photo: PhotoItemMetadata; library: PhotoLibraryRecord }> => {
    const res = await fetch(`/api/photos/libraries/${encodeURIComponent(libraryId)}/files`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name),
        'X-Relative-Path': encodeURIComponent(relativePath),
      },
      body: file,
    });
    if (!res.ok) {
      let msg = `Error ${res.status}`;
      try {
        const data = (await res.json()) as { error?: string };
        if (data.error) msg = data.error;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    return (await res.json()) as { photo: PhotoItemMetadata; library: PhotoLibraryRecord };
  },

  finalizePhotoLibrary: (token: string, libraryId: string) =>
    apiRequest<{ library: PhotoLibraryRecord; audit: AuditLogEntry }>(
      `/api/photos/libraries/${encodeURIComponent(libraryId)}/finalize`,
      { method: 'POST', token },
    ),

  verifyPhotoLibrary: (token: string, libraryId: string) =>
    apiRequest<{ valid: boolean; library: PhotoLibraryRecord; message: string }>(
      `/api/photos/libraries/${encodeURIComponent(libraryId)}/verify`,
      { method: 'POST', token },
    ),

  deletePhotoLibrary: (token: string, libraryId: string) =>
    apiRequest<{ ok: boolean; audit: AuditLogEntry }>(
      `/api/photos/libraries/${encodeURIComponent(libraryId)}`,
      { method: 'DELETE', token },
    ),

  fetchThumbnailObjectUrl: async (token: string, photoId: string): Promise<string> => {
    const res = await fetch(`/api/photos/thumbnails/${encodeURIComponent(photoId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error('Miniatura no disponible');
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  },

  downloadPhotoLibraryArchive: async (token: string, library: PhotoLibraryRecord): Promise<void> => {
    const res = await fetch(`/api/photos/libraries/${encodeURIComponent(library.id)}/download`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error('No se pudo descifrar el archivo de carpeta.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${library.folderName}.tar`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  downloadSingleOriginalPhoto: async (
    token: string,
    libraryId: string,
    photo: PhotoItemMetadata,
  ): Promise<void> => {
    const res = await fetch(
      `/api/photos/libraries/${encodeURIComponent(libraryId)}/photos/${encodeURIComponent(photo.id)}/download`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) {
      throw new Error('No se pudo extraer la fotografía original del archivo de carpeta.');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = photo.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return 'Sin registro';
  try {
    return new Date(iso).toLocaleString('es-ES', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export function formatTimeOnly(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString('es-ES', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}
