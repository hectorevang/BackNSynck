/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  CalendarClock,
  Camera,
  Cloud,
  FileText,
  Lock,
  Menu,
  Monitor,
  Moon,
  Plus,
  ShieldCheck,
  Sun,
  Vault,
  X,
} from 'lucide-react';
import { AuditView } from './components/AuditView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { DestinationsView } from './components/DestinationsView.tsx';
import { DesktopView } from './components/DesktopView.tsx';
import { JobsView } from './components/JobsView.tsx';
import { PhotosView } from './components/PhotosView.tsx';
import { VaultAuthScreen } from './components/VaultAuthScreen.tsx';
import { VaultView } from './components/VaultView.tsx';
import { api } from './lib/api.ts';
import type {
  ActiveBackupRun,
  AuditLogEntry,
  AuthMeta,
  BackSynckState,
  CloudProviderType,
  DesktopSettings,
  EncryptedSnapshot,
  NavSection,
  ScheduleFrequency,
  ThroughputPoint,
} from './types.ts';

interface ToastMessage {
  id: string;
  title: string;
  body: string;
  severity: 'info' | 'success' | 'error';
}

const SECTION_META: Record<NavSection, { label: string; icon: React.ComponentType<{ className?: string }> }> = {
  dashboard: { label: 'Panel en tiempo real', icon: Activity },
  photos: { label: 'Bibliotecas de fotos', icon: Camera },
  jobs: { label: 'Tareas y automatización', icon: CalendarClock },
  destinations: { label: 'Destinos y nube', icon: Cloud },
  vault: { label: 'Bóveda AES-256', icon: Vault },
  desktop: { label: 'Escritorio Windows', icon: Monitor },
  audit: { label: 'Registro de actividad', icon: FileText },
};

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('backsynck-theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [authMeta, setAuthMeta] = useState<AuthMeta | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  // Session token kept strictly in React memory (never persisted to localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<BackSynckState | null>(null);
  const [section, setSection] = useState<NavSection>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sseConnected, setSseConnected] = useState(false);
  const [showCreateJobModal, setShowCreateJobModal] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const stateRef = useRef<BackSynckState | null>(null);
  stateRef.current = state;

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('backsynck-theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  const pushToast = useCallback(
    (title: string, body: string, severity: ToastMessage['severity'] = 'info', triggerNative = false) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [{ id, title, body, severity }, ...prev].slice(0, 4));
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 5500);

      if (triggerNative && stateRef.current?.desktopSettings.nativeNotifications) {
        if (window.backsynckDesktop?.notify) {
          void window.backsynckDesktop.notify(title, body);
        } else if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
          new Notification(title, { body });
        }
      }
    },
    [],
  );

  const loadAuthMeta = useCallback(async () => {
    try {
      const meta = await api.getAuthStatus();
      setAuthMeta(meta);
    } catch {
      setAuthMeta({
        initialized: false,
        envPasscodeConfigured: false,
        deviceName: null,
        ownerName: null,
      });
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAuthMeta();
  }, [loadAuthMeta]);

  const refreshState = useCallback(async (activeToken: string) => {
    try {
      const fresh = await api.getState(activeToken);
      setState(fresh);
    } catch (err) {
      const status = (err as Error & { status?: number }).status;
      if (status === 401) {
        setToken(null);
        setState(null);
        void loadAuthMeta();
      }
    }
  }, [loadAuthMeta]);

  const handleLockVault = useCallback(async () => {
    if (token) {
      try {
        await api.logout(token);
      } catch {
        // Ignore network errors on logout
      }
    }
    setToken(null);
    setState(null);
    setSseConnected(false);
    await loadAuthMeta();
  }, [token, loadAuthMeta]);

  // Connect real-time SSE stream using a short-lived one-time ticket
  useEffect(() => {
    if (!token) return;
    let source: EventSource | null = null;
    let cancelled = false;
    let reconnectTimer: number | null = null;

    const connect = async () => {
      try {
        const { ticket } = await api.getSseTicket(token);
        if (cancelled) return;
        source = new EventSource(`/api/events?ticket=${encodeURIComponent(ticket)}`);

        source.addEventListener('connected', (evt) => {
          setSseConnected(true);
          try {
            const data = JSON.parse((evt as MessageEvent).data) as {
              activeRuns: ActiveBackupRun[];
              throughputHistory: ThroughputPoint[];
            };
            setState((prev) =>
              prev
                ? {
                    ...prev,
                    activeRuns: data.activeRuns,
                    throughputHistory: data.throughputHistory,
                  }
                : prev,
            );
          } catch {
            // ignore
          }
        });

        source.addEventListener('telemetry', (evt) => {
          try {
            const data = JSON.parse((evt as MessageEvent).data) as {
              throughputHistory: ThroughputPoint[];
            };
            setState((prev) => (prev ? { ...prev, throughputHistory: data.throughputHistory } : prev));
          } catch {
            // ignore
          }
        });

        source.addEventListener('run:update', (evt) => {
          try {
            const data = JSON.parse((evt as MessageEvent).data) as {
              activeRuns: ActiveBackupRun[];
            };
            setState((prev) => (prev ? { ...prev, activeRuns: data.activeRuns } : prev));
          } catch {
            // ignore
          }
        });

        source.addEventListener('run:completed', (evt) => {
          try {
            const data = JSON.parse((evt as MessageEvent).data) as {
              notification?: { title: string; body: string; severity: 'success' | 'error' };
            };
            if (data.notification) {
              pushToast(data.notification.title, data.notification.body, 'success', true);
            }
          } catch {
            // ignore
          }
          void refreshState(token);
        });

        source.addEventListener('run:failed', (evt) => {
          try {
            const data = JSON.parse((evt as MessageEvent).data) as {
              notification?: { title: string; body: string };
            };
            if (data.notification) {
              pushToast(data.notification.title, data.notification.body, 'error', true);
            }
          } catch {
            // ignore
          }
          void refreshState(token);
        });

        source.addEventListener('run:cleared', (evt) => {
          try {
            const data = JSON.parse((evt as MessageEvent).data) as {
              activeRuns: ActiveBackupRun[];
            };
            setState((prev) => (prev ? { ...prev, activeRuns: data.activeRuns } : prev));
          } catch {
            // ignore
          }
        });

        source.addEventListener('snapshot:created', () => {
          void refreshState(token);
        });

        source.addEventListener('photo:library-sealed', () => {
          void refreshState(token);
        });

        source.addEventListener('audit:new', (evt) => {
          try {
            const data = JSON.parse((evt as MessageEvent).data) as { audit: AuditLogEntry };
            setState((prev) =>
              prev
                ? {
                    ...prev,
                    auditLogs: [data.audit, ...prev.auditLogs.filter((a) => a.id !== data.audit.id)].slice(0, 250),
                  }
                : prev,
            );
          } catch {
            // ignore
          }
        });

        source.onerror = () => {
          setSseConnected(false);
          source?.close();
          if (!cancelled) {
            reconnectTimer = window.setTimeout(() => {
              void connect();
            }, 4000);
          }
        };
      } catch {
        setSseConnected(false);
      }
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      source?.close();
      setSseConnected(false);
    };
  }, [token, pushToast, refreshState]);

  // Wire Electron System Tray quick actions if running inside Electron Windows wrapper
  const handleRunJob = useCallback(
    async (jobId: string) => {
      if (!token) return;
      try {
        await api.runJob(token, jobId);
        pushToast('Respaldo iniciado', 'Cifrando datos en vivo con AES-256-GCM.', 'info');
      } catch (err) {
        pushToast('Error al ejecutar', err instanceof Error ? err.message : 'No se pudo iniciar la tarea.', 'error');
      }
    },
    [token, pushToast],
  );

  useEffect(() => {
    if (!window.backsynckDesktop?.onTrayAction || !token) return;
    return window.backsynckDesktop.onTrayAction((action) => {
      if (action === 'lock-vault') {
        void handleLockVault();
      } else if (action === 'quick-backup') {
        const firstJob = stateRef.current?.jobs[0];
        if (firstJob) {
          void handleRunJob(firstJob.id);
        }
      }
    });
  }, [token, handleLockVault, handleRunJob]);

  // Sync desktop settings to Electron process when available
  useEffect(() => {
    if (!state || !window.backsynckDesktop?.syncPreferences) return;
    void window.backsynckDesktop.syncPreferences({
      minimizeToTray: state.desktopSettings.minimizeToTray,
      launchAtStartup: state.desktopSettings.launchAtStartup,
      statusLabel: `Protegido · ${state.summary.snapshotCount} paquetes AES-256`,
    });
  }, [state]);

  // Action handlers
  const handleCreateJob = async (payload: {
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
  }) => {
    if (!token) return;
    await api.createJob(token, payload);
    await refreshState(token);
    pushToast('Tarea creada', `"${payload.name}" programada con cifrado AES-256-GCM.`, 'success');
  };

  const handleToggleJob = async (jobId: string) => {
    if (!token) return;
    const { job } = await api.toggleJob(token, jobId);
    await refreshState(token);
    pushToast(
      job.enabled ? 'Automatización activada' : 'Automatización pausada',
      job.name,
      'info',
    );
  };

  const handleDeleteJob = async (jobId: string) => {
    if (!token) return;
    await api.deleteJob(token, jobId);
    await refreshState(token);
    pushToast('Tarea eliminada', 'Las instantáneas existentes permanecen seguras en la bóveda.', 'info');
  };

  const handleCreateDestination = async (payload: {
    name: string;
    provider: CloudProviderType;
    quotaLimitGb?: number;
    config: Record<string, string | undefined>;
  }) => {
    if (!token) return;
    await api.createDestination(token, payload);
    await refreshState(token);
    pushToast('Destino guardado', `Credenciales de "${payload.name}" cifradas en la bóveda local.`, 'success');
  };

  const handleTestDestination = async (id: string) => {
    if (!token) return;
    const res = await api.testDestination(token, id);
    await refreshState(token);
    pushToast(
      res.ok ? 'Conexión verificada' : 'Error de verificación',
      res.destination.lastTestMessage || res.destination.name,
      res.ok ? 'success' : 'error',
    );
  };

  const handleDeleteDestination = async (id: string) => {
    if (!token) return;
    await api.deleteDestination(token, id);
    await refreshState(token);
    pushToast('Destino eliminado', 'Credenciales eliminadas de la bóveda cifrada.', 'info');
  };

  const handleEncryptUpload = async (payload: {
    fileName: string;
    mimeType: string;
    contentBase64: string;
    destinationIds: string[];
    compress: boolean;
  }) => {
    if (!token) return;
    const { snapshot } = await api.encryptUpload(token, payload);
    await refreshState(token);
    pushToast(
      'Archivo cifrado con AES-256-GCM',
      `${snapshot.originalName} guardado como ${snapshot.packageFile}.`,
      'success',
      true,
    );
  };

  const handleVerifySnapshot = async (id: string) => {
    if (!token) return;
    const res = await api.verifySnapshot(token, id);
    await refreshState(token);
    pushToast(
      res.valid ? 'Integridad verificada' : 'Alerta de integridad',
      res.message,
      res.valid ? 'success' : 'error',
    );
  };

  const handleDownloadSnapshot = async (snapshot: EncryptedSnapshot) => {
    if (!token) return;
    try {
      await api.downloadDecryptedSnapshot(token, snapshot);
      await refreshState(token);
      pushToast('Archivo descifrado', `Se restauró ${snapshot.originalName}.`, 'success');
    } catch (err) {
      pushToast('Error al descifrar', err instanceof Error ? err.message : 'Fallo de restauración.', 'error');
    }
  };

  const handleDeleteSnapshot = async (id: string) => {
    if (!token) return;
    await api.deleteSnapshot(token, id);
    await refreshState(token);
    pushToast('Paquete eliminado', 'El archivo .bsk fue borrado del almacenamiento local.', 'info');
  };

  const handleRotatePassword = async (currentPassword: string, newPassword: string) => {
    if (!token) return;
    await api.changePassword(token, currentPassword, newPassword);
    await refreshState(token);
  };

  const handleUpdateDesktopSettings = async (patch: Partial<DesktopSettings>) => {
    if (!token) return;
    await api.updateDesktopSettings(token, patch);
    await refreshState(token);
  };

  const handleTestNotification = async () => {
    if (!window.backsynckDesktop?.notify && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore permission error in iframe
      }
    }
    pushToast(
      'BackSynck — Notificación de escritorio',
      'La bandeja del sistema y el motor AES-256-GCM están activos y protegiendo este equipo.',
      'success',
      true,
    );
  };

  if (authLoading || !authMeta) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center">
        <p className="text-sm text-slate-500 dark:text-slate-400">Iniciando demonio local BackSynck…</p>
      </div>
    );
  }

  if (!token || !state) {
    return (
      <VaultAuthScreen
        authMeta={authMeta}
        onAuthenticated={(newToken, initialState) => {
          setToken(newToken);
          setState(initialState);
          setSection('dashboard');
        }}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
      />
    );
  }

  const navOrder: NavSection[] = [
    'dashboard',
    'photos',
    'jobs',
    'destinations',
    'vault',
    'desktop',
    'audit',
  ];
  const currentMeta = SECTION_META[section];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* Sidebar Navigation (256px desktop fixed) */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-64 shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5 whitespace-nowrap">
            <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-blue-600 flex items-center justify-center text-white">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white">
              BackSynck
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Cerrar menú"
            className="lg:hidden p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 p-3 space-y-1 overflow-y-auto" aria-label="Navegación principal">
          {navOrder.map((key) => {
            const { label, icon: Icon } = SECTION_META[key];
            const active = section === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setSection(key);
                  setMobileNavOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/80 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Bottom Device & Vault Lock Controls */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <div className="px-1">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {state.deviceName}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {state.ownerName} · AES-256-GCM
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleLockVault}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
            >
              <Lock className="w-3.5 h-3.5" />
              Bloquear
            </button>
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={darkMode ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar with Contextual Breadcrumbs & Primary Action */}
        <header className="sticky top-0 z-30 h-16 px-4 sm:px-8 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Abrir navegación"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 dark:text-slate-500 hidden sm:inline whitespace-nowrap">
                BackSynck
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-display font-semibold text-slate-900 dark:text-white truncate">
                {currentMeta.label}
              </h1>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setSection('jobs');
              setShowCreateJobModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            Nuevo respaldo
          </button>
        </header>

        {/* Active Section Viewport */}
        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">
          {section === 'dashboard' && (
            <DashboardView
              state={state}
              sseConnected={sseConnected}
              onRunJob={handleRunJob}
              onVerifySnapshot={handleVerifySnapshot}
              onDownloadSnapshot={handleDownloadSnapshot}
              onNavigate={setSection}
            />
          )}

          {section === 'photos' && (
            <PhotosView
              token={token}
              state={state}
              onRefreshState={() => refreshState(token)}
              onNotify={pushToast}
            />
          )}

          {section === 'jobs' && (
            <JobsView
              state={state}
              showCreateModal={showCreateJobModal}
              onOpenCreateModal={() => setShowCreateJobModal(true)}
              onCloseCreateModal={() => setShowCreateJobModal(false)}
              onCreateJob={handleCreateJob}
              onRunJob={handleRunJob}
              onToggleJob={handleToggleJob}
              onDeleteJob={handleDeleteJob}
            />
          )}

          {section === 'destinations' && (
            <DestinationsView
              state={state}
              onCreateDestination={handleCreateDestination}
              onTestDestination={handleTestDestination}
              onDeleteDestination={handleDeleteDestination}
            />
          )}

          {section === 'vault' && (
            <VaultView
              state={state}
              onEncryptUpload={handleEncryptUpload}
              onVerifySnapshot={handleVerifySnapshot}
              onDownloadSnapshot={handleDownloadSnapshot}
              onDeleteSnapshot={handleDeleteSnapshot}
              onRotatePassword={handleRotatePassword}
            />
          )}

          {section === 'desktop' && (
            <DesktopView
              state={state}
              onUpdateSettings={handleUpdateDesktopSettings}
              onTestNotification={handleTestNotification}
              onQuickBackup={() => {
                const firstJob = state.jobs[0];
                if (firstJob) {
                  setSection('dashboard');
                  void handleRunJob(firstJob.id);
                } else {
                  setSection('jobs');
                  setShowCreateJobModal(true);
                }
              }}
              onLockVault={() => void handleLockVault()}
            />
          )}

          {section === 'audit' && <AuditView logs={state.auditLogs} />}
        </main>
      </div>

      {/* Live Toast Notifications Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2.5rem)]"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-4 shadow-lg flex items-start justify-between gap-3"
            >
              <div className="space-y-0.5 min-w-0">
                <p
                  className={`text-xs font-semibold ${
                    toast.severity === 'error'
                      ? 'text-red-700 dark:text-red-400'
                      : toast.severity === 'success'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-slate-900 dark:text-white'
                  }`}
                >
                  {toast.title}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  {toast.body}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                aria-label="Cerrar aviso"
                className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
