import React, { useState } from 'react';
import {
  Bell,
  Check,
  Copy,
  Lock,
  Monitor,
  Play,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type { BackSynckState, DesktopSettings } from '../types.ts';

interface DesktopViewProps {
  state: BackSynckState;
  onUpdateSettings: (patch: Partial<DesktopSettings>) => Promise<void>;
  onTestNotification: () => void;
  onQuickBackup: () => void;
  onLockVault: () => void;
}

export const DesktopView: React.FC<DesktopViewProps> = ({
  state,
  onUpdateSettings,
  onTestNotification,
  onQuickBackup,
  onLockVault,
}) => {
  const settings = state.desktopSettings;
  const isElectron = Boolean(window.backsynckDesktop?.isElectron);
  const [savingField, setSavingField] = useState<string | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  const toggleSetting = async (key: keyof DesktopSettings, value: boolean | number) => {
    setSavingField(key);
    try {
      await onUpdateSettings({ [key]: value });
    } finally {
      setSavingField(null);
    }
  };

  const handleCopyPackCommand = async () => {
    try {
      await navigator.clipboard.writeText('npm install -D electron electron-builder && npm run electron:pack:win');
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2400);
    } catch {
      // ignore
    }
  };

  const ToggleRow: React.FC<{
    label: string;
    description: string;
    checked: boolean;
    field: keyof DesktopSettings;
  }> = ({ label, description, checked, field }) => (
    <div className="py-4 flex items-center justify-between gap-4">
      <div className="space-y-0.5">
        <p className="text-sm font-medium text-slate-900 dark:text-white">{label}</p>
        <p className="text-xs text-slate-500 dark:text-slate-400">{description}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={savingField === field}
        onClick={() => toggleSetting(field, !checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 ${
          checked ? 'bg-blue-700' : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </button>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Windows Desktop Automation & Security Preferences */}
        <section className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Integración Windows Desktop (Electron Fase 1)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Entorno actual: {isElectron ? 'Cliente nativo Electron Windows' : 'Modo navegador local conectado al demonio Express'}
              </p>
            </div>
            <button
              type="button"
              onClick={onTestNotification}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Bell className="w-3.5 h-3.5" />
              Probar notificación
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            <ToggleRow
              label="Minimizar a la bandeja del sistema (System Tray)"
              description="Al cerrar la ventana, BackSynck continúa ejecutando copias programadas en segundo plano."
              checked={settings.minimizeToTray}
              field="minimizeToTray"
            />
            <ToggleRow
              label="Iniciar automáticamente con Windows"
              description="Registra el servicio local al iniciar sesión en Windows mediante Electron Login Items."
              checked={settings.launchAtStartup}
              field="launchAtStartup"
            />
            <ToggleRow
              label="Notificaciones nativas del sistema operativo"
              description="Muestra avisos en el centro de notificaciones de Windows al completar o detectar fallos."
              checked={settings.nativeNotifications}
              field="nativeNotifications"
            />
            <ToggleRow
              label="Verificación criptográfica automática tras cada copia"
              description="Valida la etiqueta GCM y el resumen SHA-256 de cada paquete .bsk recién creado."
              checked={settings.verifyAfterBackup}
              field="verifyAfterBackup"
            />
            <ToggleRow
              label="Pausar sincronización con batería baja"
              description="Evita consumo intensivo de cifrado AES-256 y red en portátiles sin corriente."
              checked={settings.pauseOnBattery}
              field="pauseOnBattery"
            />

            <div className="py-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="autolock-min" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Bloqueo automático de bóveda por inactividad
                </label>
                <select
                  id="autolock-min"
                  value={settings.autoLockMinutes}
                  onChange={(e) => toggleSetting('autoLockMinutes', Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value={5}>5 minutos</option>
                  <option value={15}>15 minutos (Recomendado)</option>
                  <option value={30}>30 minutos</option>
                  <option value={60}>60 minutos</option>
                  <option value={0}>Desactivado</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="bw-limit" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Límite de ancho de banda de subida (MB/s)
                </label>
                <select
                  id="bw-limit"
                  value={settings.bandwidthLimitMbps}
                  onChange={(e) => toggleSetting('bandwidthLimitMbps', Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value={0}>Sin límite</option>
                  <option value={5}>5 MB/s</option>
                  <option value={15}>15 MB/s</option>
                  <option value={50}>50 MB/s</option>
                  <option value={100}>100 MB/s</option>
                </select>
              </div>
            </div>
          </div>
        </section>

        {/* Right: Interactive Windows System Tray Preview & Packaging Reference */}
        <div className="xl:col-span-5 space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Monitor className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Menú de bandeja del sistema (Windows)
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Acciones rápidas disponibles desde el icono de BackSynck junto al reloj de Windows.
              Puede probarlas directamente desde aquí:
            </p>

            {/* Realistic Windows Tray Context Menu */}
            <div className="border border-slate-200 dark:border-slate-700 rounded-lg bg-slate-50 dark:bg-slate-950 divide-y divide-slate-200 dark:divide-slate-800 text-xs overflow-hidden">
              <div className="px-4 py-2.5 flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  BackSynck · {state.deviceName}
                </span>
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  AES-256
                </span>
              </div>
              <div className="p-1.5 space-y-0.5">
                <button
                  type="button"
                  onClick={onQuickBackup}
                  className="w-full text-left px-3 py-2 rounded-md hover:bg-white dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center gap-2 transition-colors"
                >
                  <Play className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                  Ejecutar copia rápida ahora
                </button>
                <button
                  type="button"
                  onClick={onTestNotification}
                  className="w-full text-left px-3 py-2 rounded-md hover:bg-white dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center gap-2 transition-colors"
                >
                  <Bell className="w-3.5 h-3.5 text-slate-500" />
                  Enviar notificación de prueba
                </button>
                <button
                  type="button"
                  onClick={onLockVault}
                  className="w-full text-left px-3 py-2 rounded-md hover:bg-white dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 flex items-center gap-2 transition-colors"
                >
                  <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  Bloquear bóveda local
                </button>
              </div>
            </div>
          </section>

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Empaquetado nativo Windows (.exe / NSIS)
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Los archivos del proceso principal, puente IPC seguro (<span className="font-mono">contextIsolation: true</span>) y configuración de instalador NSIS están incluidos en la carpeta <span className="font-mono">electron/</span>.
            </p>
            <div className="p-3 rounded-lg bg-slate-950 text-slate-200 font-mono text-[11px] flex items-center justify-between gap-2 overflow-x-auto">
              <code className="whitespace-nowrap">
                npm install -D electron electron-builder &amp;&amp; npm run electron:pack:win
              </code>
              <button
                type="button"
                onClick={handleCopyPackCommand}
                aria-label="Copiar comando de empaquetado"
                className="p-1.5 rounded text-slate-400 hover:text-white shrink-0"
              >
                {copiedCmd ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
