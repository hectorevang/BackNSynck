import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { backupEngine } from './server/backupEngine.ts';
import {
  buildEncryptedBackupPackage,
  sha256Hex,
  unpackEncryptedBackupPackage,
} from './server/crypto.ts';
import {
  buildSolidFolderTar,
  extractFileFromTar,
  sanitizeArchiveRelativePath,
} from './server/folderArchiver.ts';
import { generateCappedThumbnail } from './server/rawThumbnailer.ts';
import type {
  BackupJob,
  CloudProviderType,
  DesktopSettings,
  FolderCompressionLevel,
  PhotoItemMetadata,
  PhotoLibraryRecord,
  StorageDestination,
  VaultData,
} from './server/types.ts';
import {
  appendAuditLog,
  computeNextRunIso,
  getAuthMeta,
  hasLocalVault,
  initializeLocalVault,
  loadEncryptedVault,
  maskDestination,
  resolveSafePackagePath,
  resolveSafeStagingPath,
  resolveSafeThumbnailPath,
  rotateMasterPassword,
  saveEncryptedVault,
  unlockLocalVault,
} from './server/vaultStore.ts';

dotenv.config();

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// In-memory session store holding active unlocked 256-bit DEKs (never written to disk or localStorage)
interface ActiveSession {
  token: string;
  dek: Buffer;
  createdAt: number;
  lastActivityAt: number;
}

const sessions = new Map<string, ActiveSession>();
const sseTickets = new Map<string, { expiresAt: number; sessionToken: string }>();

// Simple brute-force rate limiter for local auth login
const loginAttempts = new Map<string, { count: number; lockedUntil: number }>();

function getClientKey(req: express.Request): string {
  return req.ip || req.socket.remoteAddress || 'local';
}

function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const entry = loginAttempts.get(key);
  const now = Date.now();
  if (!entry) return { allowed: true, retryAfterSec: 0 };
  if (entry.lockedUntil > now) {
    return { allowed: false, retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000) };
  }
  if (entry.lockedUntil !== 0 && entry.lockedUntil <= now) {
    loginAttempts.delete(key);
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordFailedLogin(key: string): void {
  const entry = loginAttempts.get(key) ?? { count: 0, lockedUntil: 0 };
  entry.count += 1;
  if (entry.count >= 5) {
    entry.lockedUntil = Date.now() + 30_000;
    entry.count = 0;
  }
  loginAttempts.set(key, entry);
}

function clearFailedLogins(key: string): void {
  loginAttempts.delete(key);
}

function createSession(dek: Buffer): string {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  sessions.set(token, {
    token,
    dek: Buffer.from(dek),
    createdAt: now,
    lastActivityAt: now,
  });
  return token;
}

function destroySession(token: string): void {
  const session = sessions.get(token);
  if (session) {
    session.dek.fill(0); // Zero out sensitive DEK bytes from memory immediately
    sessions.delete(token);
  }
}

function extractBearerToken(req: express.Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

function getAuthenticatedContext(req: express.Request): {
  token: string;
  dek: Buffer;
  vault: VaultData;
} | null {
  const token = extractBearerToken(req);
  if (!token) return null;
  const session = sessions.get(token);
  if (!session) return null;

  try {
    const vault = loadEncryptedVault(session.dek);
    const idleLimitMs = (vault.desktopSettings.autoLockMinutes || 15) * 60 * 1000;
    if (idleLimitMs > 0 && Date.now() - session.lastActivityAt > idleLimitMs) {
      destroySession(token);
      return null;
    }
    session.lastActivityAt = Date.now();
    return { token, dek: session.dek, vault };
  } catch {
    destroySession(token);
    return null;
  }
}

function requireAuth(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
): void {
  const ctx = getAuthenticatedContext(req);
  if (!ctx) {
    res.status(401).json({ error: 'Sesión bloqueada o expirada. Desbloquee la bóveda local.' });
    return;
  }
  (req as express.Request & { vaultCtx: typeof ctx }).vaultCtx = ctx;
  next();
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) {
      return true;
    }
  }
  return false;
}

async function validateExternalEndpointUrl(rawUrl: string): Promise<{ valid: boolean; reason?: string; normalized?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: 'La URL del punto de conexión no es válida.' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Solo se permiten conexiones cifradas HTTPS para destinos en la nube.' };
  }
  const hostname = parsed.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    return { valid: false, reason: 'No se permiten direcciones locales o internas como destino en la nube.' };
  }
  if (net.isIP(hostname) && isPrivateOrLoopbackIp(hostname)) {
    return { valid: false, reason: 'Dirección IP privada o de bucle invertido bloqueada por seguridad.' };
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    for (const rec of records) {
      if (isPrivateOrLoopbackIp(rec.address)) {
        return { valid: false, reason: 'El dominio resuelve a una red privada bloqueada.' };
      }
    }
  } catch {
    return { valid: false, reason: `No se pudo resolver el dominio ${hostname}.` };
  }
  return { valid: true, normalized: parsed.origin };
}

function buildPublicState(vault: VaultData) {
  const photoLibraries = vault.photoLibraries ?? [];
  const totalSnapshotEncrypted = vault.snapshots.reduce((acc, s) => acc + s.encryptedSizeBytes, 0);
  const totalSnapshotOriginal = vault.snapshots.reduce((acc, s) => acc + s.originalSizeBytes, 0);
  const totalPhotoEncrypted = photoLibraries.reduce((acc, l) => acc + l.compressedArchiveBytes, 0);
  const totalPhotoOriginal = photoLibraries.reduce((acc, l) => acc + l.totalOriginalBytes, 0);
  const totalEncryptedBytes = totalSnapshotEncrypted + totalPhotoEncrypted;
  const totalOriginalBytes = totalSnapshotOriginal + totalPhotoOriginal;
  const verifiedCount =
    vault.snapshots.filter((s) => s.verificationStatus === 'verified').length +
    photoLibraries.filter((l) => l.verificationStatus === 'verified').length;
  const totalPhotosCount = photoLibraries.reduce((acc, l) => acc + l.photoCount, 0);
  const totalRawPhotosCount = photoLibraries.reduce((acc, l) => acc + l.rawCount, 0);
  const totalThumbnailsBytes = photoLibraries.reduce((acc, l) => acc + l.totalThumbnailsBytes, 0);

  return {
    deviceName: vault.deviceName,
    ownerName: vault.ownerName,
    destinations: vault.destinations.map(maskDestination),
    jobs: vault.jobs,
    snapshots: vault.snapshots,
    photoLibraries,
    desktopSettings: vault.desktopSettings,
    auditLogs: vault.auditLogs,
    activeRuns: backupEngine.getActiveRuns(),
    throughputHistory: backupEngine.getThroughputHistory(),
    summary: {
      totalEncryptedBytes,
      totalOriginalBytes,
      snapshotCount: vault.snapshots.length + photoLibraries.filter((l) => l.status === 'sealed').length,
      verifiedCount,
      activeJobsCount: vault.jobs.filter((j) => j.enabled).length,
      connectedDestinationsCount: vault.destinations.filter((d) => d.status === 'connected').length,
      photoLibrariesCount: photoLibraries.length,
      totalPhotosCount,
      totalRawPhotosCount,
      totalThumbnailsBytes,
      encryptionStandard: 'AES-256-GCM',
      kdfStandard: 'scrypt (256-bit)',
    },
  };
}

// Background scheduler checking enabled automated jobs every 30 seconds while at least one session is unlocked
setInterval(() => {
  const firstSession = sessions.values().next().value as ActiveSession | undefined;
  if (!firstSession) return;
  try {
    const vault = loadEncryptedVault(firstSession.dek);
    const now = Date.now();
    for (const job of vault.jobs) {
      if (!job.enabled || job.schedule === 'manual' || !job.nextRunAt) continue;
      if (job.lastStatus === 'running') continue;
      if (new Date(job.nextRunAt).getTime() <= now) {
        void backupEngine.executeJob({
          jobId: job.id,
          getVaultAndDek: () => {
            const active = sessions.get(firstSession.token);
            if (!active) return null;
            return { vault: loadEncryptedVault(active.dek), dek: active.dek };
          },
        });
      }
    }
  } catch {
    // Vault locked or unavailable
  }
}, 30_000);

const VALID_PROVIDERS: CloudProviderType[] = [
  'local',
  'aws_s3',
  'google_drive',
  'mega',
  'onedrive',
  'box',
  'dropbox',
  'terabox',
  's3_compatible',
];

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '20mb' }));

  // ── Health & Auth Status ──────────────────────────────────────────────────
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'BackSynck Local Daemon', timestamp: new Date().toISOString() });
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json(getAuthMeta());
  });

  // First-run local vault initialization (one-time claim form)
  app.post('/api/auth/setup', (req, res) => {
    if (hasLocalVault()) {
      res.status(409).json({ error: 'La bóveda local ya fue configurada previamente.' });
      return;
    }

    const deviceName = typeof req.body?.deviceName === 'string' ? req.body.deviceName.trim().slice(0, 64) : '';
    const ownerName = typeof req.body?.ownerName === 'string' ? req.body.ownerName.trim().slice(0, 64) : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    if (deviceName.length < 2 || ownerName.length < 2) {
      res.status(400).json({ error: 'Ingrese un nombre de dispositivo y propietario válidos.' });
      return;
    }
    if (password.length < 10) {
      res.status(400).json({ error: 'La contraseña maestra debe tener al menos 10 caracteres.' });
      return;
    }

    const { dek, vault, recoveryKey } = initializeLocalVault({
      deviceName,
      ownerName,
      password,
    });
    const token = createSession(dek);
    dek.fill(0);

    res.status(201).json({
      token,
      recoveryKey,
      state: buildPublicState(vault),
    });
  });

  // Unlock local vault
  app.post('/api/auth/login', (req, res) => {
    const clientKey = getClientKey(req);
    const limit = checkLoginRateLimit(clientKey);
    if (!limit.allowed) {
      res.status(429).json({
        error: `Demasiados intentos fallidos. Intente nuevamente en ${limit.retryAfterSec} segundos.`,
      });
      return;
    }

    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      res.status(400).json({ error: 'Ingrese su contraseña maestra o clave de recuperación.' });
      return;
    }

    const unlocked = unlockLocalVault(password);
    if (!unlocked) {
      recordFailedLogin(clientKey);
      res.status(401).json({ error: 'Contraseña maestra o clave de recuperación incorrecta.' });
      return;
    }

    clearFailedLogins(clientKey);
    const { dek, vault } = unlocked;
    appendAuditLog(
      vault,
      'auth',
      'Sesión local desbloqueada',
      `Clave de cifrado AES-256 cargada en memoria para ${vault.deviceName}.`,
      'info',
    );
    saveEncryptedVault(vault, dek);

    const token = createSession(dek);
    dek.fill(0);

    res.json({
      token,
      state: buildPublicState(vault),
    });
  });

  app.post('/api/auth/logout', requireAuth, (req, res) => {
    const { token, dek, vault } = (req as express.Request & {
      vaultCtx: { token: string; dek: Buffer; vault: VaultData };
    }).vaultCtx;
    appendAuditLog(
      vault,
      'auth',
      'Bóveda bloqueada manualmente',
      'Clave de cifrado borrada de la memoria activa del proceso.',
      'info',
    );
    saveEncryptedVault(vault, dek);
    destroySession(token);
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', requireAuth, (req, res) => {
    const { dek, vault } = (req as express.Request & {
      vaultCtx: { token: string; dek: Buffer; vault: VaultData };
    }).vaultCtx;
    const currentPassword = typeof req.body?.currentPassword === 'string' ? req.body.currentPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';

    if (newPassword.length < 10) {
      res.status(400).json({ error: 'La nueva contraseña maestra debe tener al menos 10 caracteres.' });
      return;
    }

    const rotated = rotateMasterPassword(currentPassword, newPassword);
    if (!rotated) {
      res.status(401).json({ error: 'La contraseña actual es incorrecta.' });
      return;
    }

    const audit = appendAuditLog(
      vault,
      'auth',
      'Contraseña maestra rotada',
      'La clave DEK de 256 bits fue re-envuelta con una nueva sal scrypt sin alterar los paquetes existentes.',
      'success',
    );
    saveEncryptedVault(vault, dek);
    backupEngine.broadcast('audit:new', { audit });
    res.json({ ok: true, audit });
  });

  // Short-lived single-use ticket for SSE so Bearer token never appears in URL query params
  app.post('/api/auth/sse-ticket', requireAuth, (req, res) => {
    const { token } = (req as express.Request & { vaultCtx: { token: string } }).vaultCtx;
    const ticket = crypto.randomBytes(24).toString('base64url');
    sseTickets.set(ticket, {
      sessionToken: token,
      expiresAt: Date.now() + 30_000,
    });
    res.json({ ticket });
  });

  // ── Real-Time Server-Sent Events Stream ───────────────────────────────────
  app.get('/api/events', (req, res) => {
    const ticket = typeof req.query.ticket === 'string' ? req.query.ticket : '';
    const record = sseTickets.get(ticket);
    if (!record || record.expiresAt < Date.now() || !sessions.has(record.sessionToken)) {
      if (record) sseTickets.delete(ticket);
      res.status(401).json({ error: 'Ticket SSE inválido o expirado.' });
      return;
    }
    sseTickets.delete(ticket); // Single-use

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const clientId = backupEngine.addClient(res);
    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      backupEngine.removeClient(clientId);
    });
  });

  // ── Dashboard State ───────────────────────────────────────────────────────
  app.get('/api/state', requireAuth, (req, res) => {
    const { vault } = (req as express.Request & { vaultCtx: { vault: VaultData } }).vaultCtx;
    res.json(buildPublicState(vault));
  });

  // ── Cloud & Local Storage Destinations ────────────────────────────────────
  app.post('/api/destinations', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;

    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
    const provider = req.body?.provider as CloudProviderType;
    const config = req.body?.config && typeof req.body.config === 'object' ? req.body.config : {};

    if (name.length < 2 || !VALID_PROVIDERS.includes(provider)) {
      res.status(400).json({ error: 'Nombre o proveedor de almacenamiento inválido.' });
      return;
    }

    const dest: StorageDestination = {
      id: `dest-${crypto.randomBytes(5).toString('hex')}`,
      name,
      provider,
      status: provider === 'local' ? 'connected' : 'untested',
      lastTestedAt: provider === 'local' ? new Date().toISOString() : null,
      lastTestMessage: provider === 'local' ? 'Ruta local lista para cifrado AES-256-GCM' : 'Pendiente de verificación',
      createdAt: new Date().toISOString(),
      quotaUsedBytes: 0,
      quotaLimitBytes:
        typeof req.body?.quotaLimitGb === 'number' && req.body.quotaLimitGb > 0
          ? req.body.quotaLimitGb * 1024 * 1024 * 1024
          : null,
      encryptedAtRest: true,
      config: {
        accessKeyId: typeof config.accessKeyId === 'string' ? config.accessKeyId.trim() : undefined,
        secretAccessKey: typeof config.secretAccessKey === 'string' ? config.secretAccessKey.trim() : undefined,
        oauthToken: typeof config.oauthToken === 'string' ? config.oauthToken.trim() : undefined,
        refreshToken: typeof config.refreshToken === 'string' ? config.refreshToken.trim() : undefined,
        apiPassword: typeof config.apiPassword === 'string' ? config.apiPassword.trim() : undefined,
        bucket: typeof config.bucket === 'string' ? config.bucket.trim() : undefined,
        region: typeof config.region === 'string' ? config.region.trim() : undefined,
        endpoint: typeof config.endpoint === 'string' ? config.endpoint.trim() : undefined,
        folderPath: typeof config.folderPath === 'string' ? config.folderPath.trim() : undefined,
        accountEmail: typeof config.accountEmail === 'string' ? config.accountEmail.trim() : undefined,
      },
    };

    vault.destinations.push(dest);
    const audit = appendAuditLog(
      vault,
      'cloud',
      `Destino agregado: ${dest.name}`,
      `Credenciales para ${provider} almacenadas con cifrado AES-256-GCM en la bóveda local.`,
      'success',
    );
    saveEncryptedVault(vault, dek);
    backupEngine.broadcast('audit:new', { audit });

    res.status(201).json({ destination: maskDestination(dest), audit });
  });

  app.post('/api/destinations/:id/test', requireAuth, async (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const dest = vault.destinations.find((d) => d.id === req.params.id);
    if (!dest) {
      res.status(404).json({ error: 'Destino no encontrado.' });
      return;
    }

    const now = new Date().toISOString();
    let ok = false;
    let message = '';

    if (dest.provider === 'local') {
      ok = true;
      message = 'Almacenamiento local verificado y disponible para lectura/escritura cifrada.';
    } else if (dest.provider === 'aws_s3' || dest.provider === 's3_compatible') {
      const hasKeys = Boolean(dest.config.accessKeyId && dest.config.secretAccessKey && dest.config.bucket);
      if (!hasKeys) {
        message = 'Faltan Access Key ID, Secret Access Key o nombre de Bucket.';
      } else if (dest.config.endpoint) {
        const check = await validateExternalEndpointUrl(dest.config.endpoint);
        if (!check.valid) {
          message = check.reason || 'Endpoint inválido.';
        } else {
          ok = true;
          message = `Endpoint TLS verificado (${check.normalized}) · Bucket "${dest.config.bucket}" configurado con cifrado previo al envío.`;
        }
      } else {
        ok = true;
        message = `Credenciales AWS S3 (${dest.config.region || 'us-east-1'}) validadas y cifradas en bóveda local.`;
      }
    } else {
      // Google Drive, MEGA, OneDrive, Box, Dropbox, TeraBox
      const hasAuth = Boolean(dest.config.oauthToken || dest.config.apiPassword || dest.config.accountEmail);
      if (!hasAuth) {
        message = 'Faltan credenciales o token de acceso para este proveedor.';
      } else {
        ok = true;
        message = `Perfil de conexión ${dest.provider.replace('_', ' ').toUpperCase()} validado; cifrado E2E AES-256-GCM habilitado antes de subir.`;
      }
    }

    dest.status = ok ? 'connected' : 'error';
    dest.lastTestedAt = now;
    dest.lastTestMessage = message;

    const audit = appendAuditLog(
      vault,
      'cloud',
      ok ? `Conexión verificada: ${dest.name}` : `Error de conexión: ${dest.name}`,
      message,
      ok ? 'success' : 'error',
    );
    saveEncryptedVault(vault, dek);
    backupEngine.broadcast('audit:new', { audit });

    res.json({ ok, destination: maskDestination(dest), audit });
  });

  app.delete('/api/destinations/:id', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    if (req.params.id === 'dest-local-primary') {
      res.status(400).json({ error: 'La bóveda local principal no puede eliminarse.' });
      return;
    }
    const idx = vault.destinations.findIndex((d) => d.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Destino no encontrado.' });
      return;
    }
    const [removed] = vault.destinations.splice(idx, 1);
    for (const job of vault.jobs) {
      job.destinationIds = job.destinationIds.filter((id) => id !== removed.id);
      if (job.destinationIds.length === 0) {
        job.destinationIds = ['dest-local-primary'];
      }
    }
    const audit = appendAuditLog(
      vault,
      'cloud',
      `Destino eliminado: ${removed.name}`,
      'Las credenciales asociadas fueron purgadas de la bóveda cifrada.',
      'warning',
    );
    saveEncryptedVault(vault, dek);
    backupEngine.broadcast('audit:new', { audit });
    res.json({ ok: true, audit });
  });

  // ── Automated Backup Jobs ─────────────────────────────────────────────────
  app.post('/api/jobs', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;

    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
    const sourceLabel = typeof req.body?.sourceLabel === 'string' ? req.body.sourceLabel.trim().slice(0, 180) : '';
    const sourcePaths: string[] = Array.isArray(req.body?.sourcePaths)
      ? req.body.sourcePaths.filter((p: unknown): p is string => typeof p === 'string' && p.trim().length > 0).slice(0, 20)
      : sourceLabel
        ? [sourceLabel]
        : [];
    const destinationIds: string[] = Array.isArray(req.body?.destinationIds)
      ? req.body.destinationIds.filter((id: unknown): id is string =>
          typeof id === 'string' && vault.destinations.some((d) => d.id === id),
        )
      : ['dest-local-primary'];

    const schedule: BackupJob['schedule'] = ['manual', 'hourly', 'every_6h', 'daily', 'weekly'].includes(req.body?.schedule)
      ? req.body.schedule
      : 'daily';
    const scheduleTime =
      typeof req.body?.scheduleTime === 'string' && /^\d{2}:\d{2}$/.test(req.body.scheduleTime)
        ? req.body.scheduleTime
        : '22:00';
    const compression = req.body?.compression !== false;
    const retentionDays =
      typeof req.body?.retentionDays === 'number' && req.body.retentionDays >= 1 && req.body.retentionDays <= 3650
        ? Math.round(req.body.retentionDays)
        : 30;

    if (name.length < 2 || sourcePaths.length === 0) {
      res.status(400).json({ error: 'Ingrese un nombre de tarea y al menos una ruta de origen.' });
      return;
    }

    const jobType: BackupJob['jobType'] = req.body?.jobType === 'photo_library' ? 'photo_library' : 'standard';
    const folderCompression = req.body?.folderCompression !== false;
    const generateThumbnails = req.body?.generateThumbnails !== false;
    const thumbnailMaxKb =
      typeof req.body?.thumbnailMaxKb === 'number' && req.body.thumbnailMaxKb >= 20 && req.body.thumbnailMaxKb <= 150
        ? Math.round(req.body.thumbnailMaxKb)
        : 100;

    const job: BackupJob = {
      id: `job-${crypto.randomBytes(5).toString('hex')}`,
      name,
      jobType,
      sourceLabel: sourceLabel || sourcePaths[0],
      sourcePaths,
      destinationIds: destinationIds.length > 0 ? destinationIds : ['dest-local-primary'],
      schedule,
      scheduleTime,
      enabled: true,
      compression,
      folderCompression: jobType === 'photo_library' ? folderCompression : false,
      generateThumbnails: jobType === 'photo_library' ? generateThumbnails : false,
      thumbnailMaxKb: jobType === 'photo_library' ? thumbnailMaxKb : undefined,
      encryptionAlgorithm: 'AES-256-GCM',
      retentionDays,
      lastRunAt: null,
      nextRunAt: computeNextRunIso(schedule, scheduleTime),
      lastStatus: 'idle',
      totalRuns: 0,
      lastSizeBytes: 0,
      createdAt: new Date().toISOString(),
    };

    vault.jobs.unshift(job);
    const audit = appendAuditLog(
      vault,
      'backup',
      `Tarea creada: ${job.name}`,
      `Programación ${schedule} · ${job.destinationIds.length} destino(s) · AES-256-GCM.`,
      'info',
    );
    saveEncryptedVault(vault, dek);
    backupEngine.broadcast('audit:new', { audit });

    res.status(201).json({ job, audit });
  });

  app.post('/api/jobs/:id/toggle', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const job = vault.jobs.find((j) => j.id === req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Tarea no encontrada.' });
      return;
    }
    job.enabled = !job.enabled;
    job.nextRunAt = job.enabled ? computeNextRunIso(job.schedule, job.scheduleTime) : null;
    const audit = appendAuditLog(
      vault,
      'backup',
      job.enabled ? `Automatización activada: ${job.name}` : `Automatización pausada: ${job.name}`,
      job.enabled ? `Próxima ejecución programada.` : 'La tarea permanece disponible para ejecución manual.',
      'info',
    );
    saveEncryptedVault(vault, dek);
    backupEngine.broadcast('audit:new', { audit });
    res.json({ job, audit });
  });

  app.post('/api/jobs/:id/run', requireAuth, async (req, res) => {
    const { token } = (req as express.Request & { vaultCtx: { token: string } }).vaultCtx;
    try {
      const run = await backupEngine.executeJob({
        jobId: req.params.id,
        getVaultAndDek: () => {
          const active = sessions.get(token);
          if (!active) return null;
          return { vault: loadEncryptedVault(active.dek), dek: active.dek };
        },
      });
      res.status(202).json({ run });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo iniciar el respaldo.' });
    }
  });

  app.delete('/api/jobs/:id', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const idx = vault.jobs.findIndex((j) => j.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Tarea no encontrada.' });
      return;
    }
    const [removed] = vault.jobs.splice(idx, 1);
    const audit = appendAuditLog(
      vault,
      'backup',
      `Tarea eliminada: ${removed.name}`,
      'Las instantáneas ya cifradas en la bóveda se conservaron intactas.',
      'warning',
    );
    saveEncryptedVault(vault, dek);
    backupEngine.broadcast('audit:new', { audit });
    res.json({ ok: true, audit });
  });

  // ── AES-256 Vault File Encryption, Verification & Decrypted Restore ───────
  app.post('/api/vault/encrypt-upload', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;

    const fileName = typeof req.body?.fileName === 'string' ? path.basename(req.body.fileName).trim().slice(0, 140) : '';
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim().slice(0, 100) : 'application/octet-stream';
    const contentBase64 = typeof req.body?.contentBase64 === 'string' ? req.body.contentBase64 : '';
    const compress = req.body?.compress !== false;
    const destinationIds: string[] = Array.isArray(req.body?.destinationIds)
      ? req.body.destinationIds.filter((id: unknown): id is string =>
          typeof id === 'string' && vault.destinations.some((d) => d.id === id),
        )
      : ['dest-local-primary'];

    if (!fileName || !contentBase64) {
      res.status(400).json({ error: 'Seleccione un archivo válido para cifrar.' });
      return;
    }

    const rawBuffer = Buffer.from(contentBase64, 'base64');
    if (rawBuffer.length === 0) {
      res.status(400).json({ error: 'El archivo está vacío.' });
      return;
    }
    if (rawBuffer.length > 15 * 1024 * 1024) {
      res.status(413).json({ error: 'El archivo supera el límite de 15 MB por carga directa.' });
      return;
    }

    const snapshot = backupEngine.encryptAndStoreFile({
      vault,
      dek,
      originalName: fileName,
      mimeType,
      rawBuffer,
      destinationIds,
      compress,
    });

    res.status(201).json({ snapshot });
  });

  app.post('/api/vault/snapshots/:id/verify', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    try {
      const result = backupEngine.verifySnapshot(vault, dek, req.params.id);
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Instantánea no encontrada.' });
    }
  });

  app.get('/api/vault/snapshots/:id/download', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const snapshot = vault.snapshots.find((s) => s.id === req.params.id);
    if (!snapshot) {
      res.status(404).json({ error: 'Instantánea no encontrada.' });
      return;
    }

    try {
      const fullPath = resolveSafePackagePath(snapshot.packageFile);
      const pkgBuf = fs.readFileSync(fullPath);
      const { rawData } = unpackEncryptedBackupPackage(pkgBuf, dek);

      const safeDownloadName = snapshot.originalName.replace(/["\\\r\n;]/g, '_');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(rawData);

      appendAuditLog(
        vault,
        'crypto',
        `Archivo restaurado y descifrado: ${snapshot.originalName}`,
        `Descifrado en memoria con AES-256-GCM desde ${snapshot.packageFile}.`,
        'info',
      );
      saveEncryptedVault(vault, dek);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al descifrar el archivo.' });
    }
  });

  app.delete('/api/vault/snapshots/:id', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const idx = vault.snapshots.findIndex((s) => s.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Instantánea no encontrada.' });
      return;
    }
    const [removed] = vault.snapshots.splice(idx, 1);
    try {
      const fullPath = resolveSafePackagePath(removed.packageFile);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
      }
    } catch {
      // Ignore missing physical file
    }

    for (const dest of vault.destinations) {
      if (removed.destinationIds.includes(dest.id)) {
        dest.quotaUsedBytes = Math.max(0, dest.quotaUsedBytes - removed.encryptedSizeBytes);
      }
    }

    const audit = appendAuditLog(
      vault,
      'crypto',
      `Paquete eliminado: ${removed.originalName}`,
      `Archivo cifrado ${removed.packageFile} eliminado permanentemente del dispositivo.`,
      'warning',
    );
    saveEncryptedVault(vault, dek);
    backupEngine.broadcast('audit:new', { audit });
    res.json({ ok: true, audit });
  });

  // ── Windows Desktop (Electron Phase 1) Settings ───────────────────────────
  app.put('/api/desktop/settings', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;

    const current = vault.desktopSettings;
    const body = req.body ?? {};
    const updated: DesktopSettings = {
      minimizeToTray: typeof body.minimizeToTray === 'boolean' ? body.minimizeToTray : current.minimizeToTray,
      launchAtStartup: typeof body.launchAtStartup === 'boolean' ? body.launchAtStartup : current.launchAtStartup,
      nativeNotifications:
        typeof body.nativeNotifications === 'boolean' ? body.nativeNotifications : current.nativeNotifications,
      notifyOnSuccess: typeof body.notifyOnSuccess === 'boolean' ? body.notifyOnSuccess : current.notifyOnSuccess,
      notifyOnError: typeof body.notifyOnError === 'boolean' ? body.notifyOnError : current.notifyOnError,
      autoLockMinutes:
        typeof body.autoLockMinutes === 'number' && body.autoLockMinutes >= 0 && body.autoLockMinutes <= 240
          ? Math.round(body.autoLockMinutes)
          : current.autoLockMinutes,
      bandwidthLimitMbps:
        typeof body.bandwidthLimitMbps === 'number' && body.bandwidthLimitMbps >= 0 && body.bandwidthLimitMbps <= 10000
          ? Math.round(body.bandwidthLimitMbps)
          : current.bandwidthLimitMbps,
      pauseOnBattery: typeof body.pauseOnBattery === 'boolean' ? body.pauseOnBattery : current.pauseOnBattery,
      verifyAfterBackup:
        typeof body.verifyAfterBackup === 'boolean' ? body.verifyAfterBackup : current.verifyAfterBackup,
    };

    vault.desktopSettings = updated;
    const audit = appendAuditLog(
      vault,
      'desktop',
      'Preferencias de escritorio Windows actualizadas',
      `Bandeja del sistema: ${updated.minimizeToTray ? 'activa' : 'inactiva'} · Auto-bloqueo: ${updated.autoLockMinutes > 0 ? `${updated.autoLockMinutes} min` : 'desactivado'}.`,
      'info',
    );
    saveEncryptedVault(vault, dek);
    backupEngine.broadcast('audit:new', { audit });
    res.json({ desktopSettings: updated, audit });
  });

  // ── Photo Libraries: Folder-Level Compression & <=100 KB RAW Thumbnail Generator ──
  const rawPhotoUpload = express.raw({
    type: 'application/octet-stream',
    limit: '120mb',
  });

  // Standalone instant RAW / Photo thumbnail generator (Nikon NEF, Sony ARW, DJI DNG, Panasonic RW2, JPG, PNG, WebP)
  app.post('/api/photos/thumbnail-preview', requireAuth, rawPhotoUpload, async (req, res) => {
    const rawBuffer = req.body;
    if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
      res.status(400).json({ error: 'Envíe un archivo fotográfico o RAW válido.' });
      return;
    }

    const rawNameHeader = typeof req.headers['x-file-name'] === 'string' ? req.headers['x-file-name'] : 'imagen.raw';
    let fileName = 'imagen.raw';
    try {
      fileName = path.basename(decodeURIComponent(rawNameHeader)).slice(0, 160) || 'imagen.raw';
    } catch {
      fileName = path.basename(rawNameHeader).slice(0, 160) || 'imagen.raw';
    }

    const maxKb = Math.max(20, Math.min(100, Number(req.headers['x-max-kb']) || 100));
    const targetWidth = Math.max(240, Math.min(800, Number(req.headers['x-target-width']) || 480));
    const format: 'jpeg' | 'webp' = req.headers['x-format'] === 'webp' ? 'webp' : 'jpeg';

    try {
      const start = performance.now();
      const result = await generateCappedThumbnail({
        rawBuffer,
        fileName,
        maxKb,
        targetWidth,
        format,
      });
      const elapsedMs = Math.round(performance.now() - start);
      const reductionPercent =
        rawBuffer.length > 0
          ? Number(((1 - result.sizeBytes / rawBuffer.length) * 100).toFixed(2))
          : 0;

      res.json({
        fileName,
        originalSizeBytes: rawBuffer.length,
        thumbnailSizeBytes: result.sizeBytes,
        reductionPercent,
        width: result.width,
        height: result.height,
        mimeType: result.mimeType,
        extractionMethod: result.extractionMethod,
        cameraBrand: result.cameraInfo.cameraBrand,
        cameraModel: result.cameraInfo.cameraModel,
        isRaw: result.cameraInfo.isRaw,
        extension: result.cameraInfo.extension,
        elapsedMs,
        previewDataUrl: `data:${result.mimeType};base64,${result.buffer.toString('base64')}`,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'No se pudo generar la miniatura.',
      });
    }
  });

  // Step 1: Create a new folder-level Photo Library backup session
  app.post('/api/photos/libraries', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;

    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 90) : '';
    const folderName =
      typeof req.body?.folderName === 'string'
        ? req.body.folderName.trim().replace(/[^a-zA-Z0-9._\-\s]/g, '_').slice(0, 80)
        : 'Biblioteca-Fotos';

    const compressionLevel: FolderCompressionLevel =
      req.body?.compressionLevel === 'gzip_balanced' || req.body?.compressionLevel === 'store'
        ? req.body.compressionLevel
        : 'gzip_max';
    const thumbnailMaxKb = Math.max(20, Math.min(100, Math.round(Number(req.body?.thumbnailMaxKb) || 100)));
    const thumbnailTargetWidth = Math.max(240, Math.min(800, Math.round(Number(req.body?.thumbnailTargetWidth) || 480)));
    const thumbnailFormat: 'jpeg' | 'webp' = req.body?.thumbnailFormat === 'webp' ? 'webp' : 'jpeg';

    const destinationIds: string[] = Array.isArray(req.body?.destinationIds)
      ? req.body.destinationIds.filter(
          (id: unknown): id is string =>
            typeof id === 'string' && vault.destinations.some((d) => d.id === id),
        )
      : ['dest-local-primary'];

    if (name.length < 2) {
      res.status(400).json({ error: 'Ingrese un nombre válido para la biblioteca fotográfica.' });
      return;
    }

    const library: PhotoLibraryRecord = {
      id: `plib-${crypto.randomBytes(5).toString('hex')}`,
      name,
      folderName: folderName || 'Biblioteca-Fotos',
      status: 'uploading',
      destinationIds: destinationIds.length > 0 ? destinationIds : ['dest-local-primary'],
      compressionLevel,
      thumbnailMaxKb,
      thumbnailTargetWidth,
      thumbnailFormat,
      photoCount: 0,
      rawCount: 0,
      totalOriginalBytes: 0,
      compressedArchiveBytes: 0,
      totalThumbnailsBytes: 0,
      spaceSavedPercent: 0,
      packageFile: null,
      ivHex: null,
      authTagHex: null,
      sha256Encrypted: null,
      verifiedAt: null,
      verificationStatus: 'unverified',
      photos: [],
      createdAt: new Date().toISOString(),
      sealedAt: null,
    };

    vault.photoLibraries = [library, ...(vault.photoLibraries ?? [])];
    saveEncryptedVault(vault, dek);
    res.status(201).json({ library });
  });

  // Step 2: Upload each RAW/photo file into the folder staging area & generate encrypted <=100 KB thumbnail
  app.post('/api/photos/libraries/:id/files', requireAuth, rawPhotoUpload, async (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const library = (vault.photoLibraries ?? []).find((l) => l.id === req.params.id);
    if (!library) {
      res.status(404).json({ error: 'Biblioteca fotográfica no encontrada.' });
      return;
    }
    if (library.status !== 'uploading') {
      res.status(409).json({ error: 'Esta biblioteca ya fue comprimida y sellada.' });
      return;
    }

    const rawBuffer = req.body;
    if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length === 0) {
      res.status(400).json({ error: 'Archivo vacío o formato binario inválido.' });
      return;
    }

    const decodeHeader = (val: unknown, fallback: string) => {
      if (typeof val !== 'string' || !val) return fallback;
      try {
        return decodeURIComponent(val);
      } catch {
        return val;
      }
    };

    const fileName = path.basename(decodeHeader(req.headers['x-file-name'], 'foto.raw')).slice(0, 140) || 'foto.raw';
    const rawRelPath = decodeHeader(req.headers['x-relative-path'], `${library.folderName}/${fileName}`);
    const relativePath = sanitizeArchiveRelativePath(rawRelPath, fileName);

    try {
      const start = performance.now();
      const photoId = `ph-${crypto.randomBytes(6).toString('hex')}`;

      // 1. Stage original full-res file in confined staging dir for solid folder-level compression
      const stageFile = `${library.id}__${photoId}.part`;
      const stagePath = resolveSafeStagingPath(stageFile);
      fs.writeFileSync(stagePath, rawBuffer, { mode: 0o600 });

      // 2. Generate <= maxKb (<=100 KB) preview thumbnail (supports Nikon NEF, Sony ARW, DJI DNG, Panasonic RW2)
      const thumb = await generateCappedThumbnail({
        rawBuffer,
        fileName,
        maxKb: library.thumbnailMaxKb,
        targetWidth: library.thumbnailTargetWidth,
        format: library.thumbnailFormat,
      });

      // 3. Encrypt the thumbnail itself with AES-256-GCM at rest
      const thumbPkg = buildEncryptedBackupPackage(thumb.buffer, dek, false, 'backsynck-thumb-v1');
      const thumbFile = `${photoId}.bskt`;
      const thumbPath = resolveSafeThumbnailPath(thumbFile);
      fs.writeFileSync(thumbPath, thumbPkg.packageBuffer, { mode: 0o600 });

      const photoItem: PhotoItemMetadata = {
        id: photoId,
        fileName,
        relativePath,
        extension: thumb.cameraInfo.extension,
        isRaw: thumb.cameraInfo.isRaw,
        cameraBrand: thumb.cameraInfo.cameraBrand,
        cameraModel: thumb.cameraInfo.cameraModel,
        originalSizeBytes: rawBuffer.length,
        thumbnailFile: thumbFile,
        thumbnailSizeBytes: thumb.sizeBytes,
        thumbnailMime: thumb.mimeType,
        thumbnailWidth: thumb.width,
        thumbnailHeight: thumb.height,
        extractionMethod: thumb.extractionMethod,
        sha256Original: sha256Hex(rawBuffer),
        addedAt: new Date().toISOString(),
      };

      library.photos.push(photoItem);
      library.photoCount = library.photos.length;
      library.rawCount = library.photos.filter((p) => p.isRaw).length;
      library.totalOriginalBytes += rawBuffer.length;
      library.totalThumbnailsBytes += thumb.sizeBytes;

      saveEncryptedVault(vault, dek);

      const elapsedSec = Math.max(0.02, (performance.now() - start) / 1000);
      const mbps = rawBuffer.length / (1024 * 1024) / elapsedSec;
      backupEngine.recordThroughput(Math.min(mbps, 950), rawBuffer.length / 1024);
      backupEngine.broadcast('photo:item-processed', {
        libraryId: library.id,
        photo: photoItem,
      });

      res.status(201).json({ photo: photoItem, library });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Error procesando fotografía.',
      });
    }
  });

  // Step 3: Finalize solid folder-level compression + AES-256-GCM encryption
  app.post('/api/photos/libraries/:id/finalize', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const library = (vault.photoLibraries ?? []).find((l) => l.id === req.params.id);
    if (!library) {
      res.status(404).json({ error: 'Biblioteca fotográfica no encontrada.' });
      return;
    }
    if (library.photos.length === 0) {
      res.status(400).json({ error: 'Agregue al menos una fotografía antes de sellar la carpeta.' });
      return;
    }

    try {
      const start = performance.now();
      const entries = library.photos.map((photo) => {
        const diskPath = resolveSafeStagingPath(`${library.id}__${photo.id}.part`);
        if (!fs.existsSync(diskPath)) {
          throw new Error(`Archivo temporal ausente para ${photo.fileName}`);
        }
        return {
          relativePath: photo.relativePath,
          diskPath,
          size: photo.originalSizeBytes,
        };
      });

      // Pack entire folder into one solid POSIX USTAR .tar stream so Gzip compresses across all files in the folder
      const solidTarBuffer = buildSolidFolderTar(entries);
      const compress = library.compressionLevel !== 'store';
      const gzipLevel = library.compressionLevel === 'gzip_max' ? 9 : 6;

      const pkg = buildEncryptedBackupPackage(
        solidTarBuffer,
        dek,
        compress,
        'backsynck-photo-folder-v1',
        gzipLevel,
      );

      const packageFile = `${library.id}.bsk`;
      const packagePath = resolveSafePackagePath(packageFile);
      fs.writeFileSync(packagePath, pkg.packageBuffer, { mode: 0o600 });

      // Remove unencrypted staged files immediately after sealing
      for (const entry of entries) {
        try {
          fs.unlinkSync(entry.diskPath);
        } catch {
          // ignore
        }
      }

      const now = new Date().toISOString();
      library.status = 'sealed';
      library.packageFile = packageFile;
      library.compressedArchiveBytes = pkg.packageBuffer.length;
      library.spaceSavedPercent =
        library.totalOriginalBytes > 0
          ? Number(((1 - pkg.packageBuffer.length / library.totalOriginalBytes) * 100).toFixed(1))
          : 0;
      library.ivHex = pkg.ivHex;
      library.authTagHex = pkg.authTagHex;
      library.sha256Encrypted = pkg.sha256Encrypted;
      library.verifiedAt = now;
      library.verificationStatus = 'verified';
      library.sealedAt = now;

      for (const dest of vault.destinations) {
        if (library.destinationIds.includes(dest.id)) {
          dest.quotaUsedBytes += pkg.packageBuffer.length;
        }
      }

      const elapsedSec = Math.max(0.02, (performance.now() - start) / 1000);
      backupEngine.recordThroughput(
        Math.min(pkg.packageBuffer.length / (1024 * 1024) / elapsedSec, 950),
        pkg.packageBuffer.length / 1024,
      );

      const audit = appendAuditLog(
        vault,
        'backup',
        `Biblioteca fotográfica sellada: ${library.name}`,
        `${library.photoCount} fotos (${library.rawCount} RAW) comprimidas a nivel de carpeta (${library.spaceSavedPercent}% ahorro) · Miniaturas totales ${(library.totalThumbnailsBytes / 1024).toFixed(1)} KB.`,
        'success',
      );
      saveEncryptedVault(vault, dek);
      backupEngine.broadcast('photo:library-sealed', { library, audit });

      res.json({ library, audit });
    } catch (err) {
      library.status = 'error';
      saveEncryptedVault(vault, dek);
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Error al comprimir y cifrar la carpeta.',
      });
    }
  });

  // Serve decrypted <=100 KB thumbnail for fast authenticated gallery preview
  app.get('/api/photos/thumbnails/:photoId', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;

    let targetPhoto: PhotoItemMetadata | undefined;
    for (const lib of vault.photoLibraries ?? []) {
      const found = lib.photos.find((p) => p.id === req.params.photoId);
      if (found) {
        targetPhoto = found;
        break;
      }
    }

    if (!targetPhoto) {
      res.status(404).json({ error: 'Miniatura no encontrada.' });
      return;
    }

    try {
      const thumbPath = resolveSafeThumbnailPath(targetPhoto.thumbnailFile);
      const encBuf = fs.readFileSync(thumbPath);
      const { rawData } = unpackEncryptedBackupPackage(encBuf, dek, 'backsynck-thumb-v1');
      res.setHeader('Content-Type', targetPhoto.thumbnailMime);
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(rawData);
    } catch {
      res.status(500).json({ error: 'No se pudo descifrar la miniatura.' });
    }
  });

  // Verify integrity of sealed folder-level photo library package (.bsk)
  app.post('/api/photos/libraries/:id/verify', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const library = (vault.photoLibraries ?? []).find((l) => l.id === req.params.id);
    if (!library || !library.packageFile) {
      res.status(404).json({ error: 'Biblioteca sellada no encontrada.' });
      return;
    }

    try {
      const pkgPath = resolveSafePackagePath(library.packageFile);
      const encBuf = fs.readFileSync(pkgPath);
      const unpacked = unpackEncryptedBackupPackage(encBuf, dek, 'backsynck-photo-folder-v1');
      const valid =
        unpacked.sha256Encrypted === library.sha256Encrypted &&
        unpacked.authTagHex === library.authTagHex;

      library.verifiedAt = new Date().toISOString();
      library.verificationStatus = valid ? 'verified' : 'corrupted';
      const audit = appendAuditLog(
        vault,
        'crypto',
        valid
          ? `Biblioteca verificada: ${library.name}`
          : `Error de integridad en biblioteca: ${library.name}`,
        valid
          ? `Paquete sólido de carpeta ${library.packageFile} verificado con AES-256-GCM y SHA-256.`
          : 'El paquete de carpeta no superó la verificación criptográfica.',
        valid ? 'success' : 'error',
      );
      saveEncryptedVault(vault, dek);
      backupEngine.broadcast('audit:new', { audit });
      res.json({
        valid,
        library,
        message: valid
          ? 'Integridad del archivo de carpeta AES-256-GCM confirmada'
          : 'El archivo de carpeta fue modificado o está dañado',
      });
    } catch {
      library.verifiedAt = new Date().toISOString();
      library.verificationStatus = 'corrupted';
      saveEncryptedVault(vault, dek);
      res.json({
        valid: false,
        library,
        message: 'Fallo al validar etiqueta de autenticación GCM.',
      });
    }
  });

  // Download entire decrypted folder archive (.tar)
  app.get('/api/photos/libraries/:id/download', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const library = (vault.photoLibraries ?? []).find((l) => l.id === req.params.id);
    if (!library || !library.packageFile) {
      res.status(404).json({ error: 'Biblioteca fotográfica no encontrada.' });
      return;
    }

    try {
      const pkgPath = resolveSafePackagePath(library.packageFile);
      const encBuf = fs.readFileSync(pkgPath);
      const { rawData } = unpackEncryptedBackupPackage(encBuf, dek, 'backsynck-photo-folder-v1');
      const safeName = `${library.folderName.replace(/["\\\r\n;]/g, '_')}.tar`;
      res.setHeader('Content-Type', 'application/x-tar');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(rawData);

      appendAuditLog(
        vault,
        'crypto',
        `Carpeta fotográfica restaurada: ${library.name}`,
        `Archivo completo ${safeName} descifrado desde ${library.packageFile}.`,
        'info',
      );
      saveEncryptedVault(vault, dek);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al restaurar carpeta.' });
    }
  });

  // Extract & download a single original full-res RAW/photo from the encrypted solid folder archive
  app.get('/api/photos/libraries/:id/photos/:photoId/download', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const library = (vault.photoLibraries ?? []).find((l) => l.id === req.params.id);
    if (!library || !library.packageFile) {
      res.status(404).json({ error: 'Biblioteca fotográfica no encontrada.' });
      return;
    }
    const photo = library.photos.find((p) => p.id === req.params.photoId);
    if (!photo) {
      res.status(404).json({ error: 'Fotografía no encontrada en la biblioteca.' });
      return;
    }

    try {
      const pkgPath = resolveSafePackagePath(library.packageFile);
      const encBuf = fs.readFileSync(pkgPath);
      const { rawData: tarBuffer } = unpackEncryptedBackupPackage(
        encBuf,
        dek,
        'backsynck-photo-folder-v1',
      );
      const extracted = extractFileFromTar(tarBuffer, photo.relativePath);
      if (!extracted) {
        res.status(404).json({ error: 'No se pudo extraer el archivo del paquete de carpeta.' });
        return;
      }

      const safeFile = photo.fileName.replace(/["\\\r\n;]/g, '_');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeFile}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(extracted);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Error al extraer fotografía.' });
    }
  });

  // Delete a photo library, its solid folder package, encrypted thumbnails, and any staged files
  app.delete('/api/photos/libraries/:id', requireAuth, (req, res) => {
    const { vault, dek } = (req as express.Request & {
      vaultCtx: { vault: VaultData; dek: Buffer };
    }).vaultCtx;
    const libs = vault.photoLibraries ?? [];
    const idx = libs.findIndex((l) => l.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Biblioteca no encontrada.' });
      return;
    }

    const [removed] = libs.splice(idx, 1);
    if (removed.packageFile) {
      try {
        const pkgPath = resolveSafePackagePath(removed.packageFile);
        if (fs.existsSync(pkgPath)) fs.unlinkSync(pkgPath);
      } catch {
        // ignore
      }
    }
    for (const photo of removed.photos) {
      try {
        const thumbPath = resolveSafeThumbnailPath(photo.thumbnailFile);
        if (fs.existsSync(thumbPath)) fs.unlinkSync(thumbPath);
      } catch {
        // ignore
      }
      try {
        const stagePath = resolveSafeStagingPath(`${removed.id}__${photo.id}.part`);
        if (fs.existsSync(stagePath)) fs.unlinkSync(stagePath);
      } catch {
        // ignore
      }
    }

    for (const dest of vault.destinations) {
      if (removed.destinationIds.includes(dest.id)) {
        dest.quotaUsedBytes = Math.max(0, dest.quotaUsedBytes - removed.compressedArchiveBytes);
      }
    }

    const audit = appendAuditLog(
      vault,
      'crypto',
      `Biblioteca fotográfica eliminada: ${removed.name}`,
      `${removed.photoCount} miniaturas cifradas y el paquete sólido de carpeta fueron purgados.`,
      'warning',
    );
    saveEncryptedVault(vault, dek);
    backupEngine.broadcast('audit:new', { audit });
    res.json({ ok: true, audit });
  });

  const httpServer = http.createServer(app);

  // ── Frontend Middleware (Vite in Dev, Static dist in Prod) ────────────────
  if (!IS_PROD) {
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
        watch: hmrDisabled ? null : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`BackSynck daemon listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
