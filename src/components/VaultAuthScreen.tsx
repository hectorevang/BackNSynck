import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Lock,
  Monitor,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import type { AuthMeta, BackSynckState } from '../types.ts';

interface VaultAuthScreenProps {
  authMeta: AuthMeta;
  onAuthenticated: (token: string, state: BackSynckState) => void;
  darkMode: boolean;
  onToggleTheme: () => void;
}

function scorePassword(pwd: string): { score: number; label: string; colorClass: string } {
  let score = 0;
  if (pwd.length >= 10) score += 1;
  if (pwd.length >= 14) score += 1;
  if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) score += 1;
  if (/\d/.test(pwd)) score += 1;
  if (/[^A-Za-z0-9]/.test(pwd)) score += 1;

  if (pwd.length === 0) return { score: 0, label: 'Mínimo 10 caracteres', colorClass: 'bg-slate-200 dark:bg-slate-800' };
  if (score <= 2) return { score, label: 'Seguridad básica', colorClass: 'bg-amber-600' };
  if (score <= 4) return { score, label: 'Seguridad alta', colorClass: 'bg-blue-600' };
  return { score, label: 'Seguridad robusta (AES-256)', colorClass: 'bg-emerald-600' };
}

export const VaultAuthScreen: React.FC<VaultAuthScreenProps> = ({
  authMeta,
  onAuthenticated,
  darkMode,
  onToggleTheme,
}) => {
  const isFirstRun = !authMeta.initialized && !authMeta.envPasscodeConfigured;

  const [deviceName, setDeviceName] = useState('Estación-Windows-01');
  const [ownerName, setOwnerName] = useState('Administrador Local');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Recovery key confirmation step right after first-run initialization
  const [pendingSession, setPendingSession] = useState<{
    token: string;
    recoveryKey: string;
    state: BackSynckState;
  } | null>(null);
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  const strength = useMemo(() => scorePassword(password), [password]);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 10) {
      setError('La contraseña maestra debe tener al menos 10 caracteres.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Las contraseñas no coinciden.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await api.setupVault({
        deviceName: deviceName.trim(),
        ownerName: ownerName.trim(),
        password,
      });
      setPendingSession(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo inicializar la bóveda.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!password.trim()) {
      setError('Ingrese su contraseña maestra para desbloquear la bóveda.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await api.login(password);
      onAuthenticated(result.token, result.state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de autenticación.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopyRecovery = async () => {
    if (!pendingSession) return;
    try {
      await navigator.clipboard.writeText(pendingSession.recoveryKey);
      setCopiedRecovery(true);
      setTimeout(() => setCopiedRecovery(false), 2500);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleDownloadRecovery = () => {
    if (!pendingSession) return;
    const content = [
      'BACKSYNCK — CLAVE DE RECUPERACIÓN DE BÓVEDA LOCAL (AES-256-GCM)',
      `Dispositivo: ${pendingSession.state.deviceName}`,
      `Propietario: ${pendingSession.state.ownerName}`,
      `Fecha de generación: ${new Date().toISOString()}`,
      '',
      `CLAVE DE RECUPERACIÓN: ${pendingSession.recoveryKey}`,
      '',
      'Guarde este archivo fuera del dispositivo en un lugar seguro.',
      'Esta clave permite recuperar el acceso a su clave DEK de 256 bits si olvida su contraseña maestra.',
    ].join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backsynck-recovery-${pendingSession.state.deviceName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Minimal Top Bar */}
      <header className="h-16 px-6 lg:px-10 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-8">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <div className="w-8 h-8 rounded-lg bg-slate-900 dark:bg-blue-600 flex items-center justify-center text-white">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
            BackSynck
          </span>
        </div>

        <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span>Fase 1 Escritorio Windows</span>
          <span aria-hidden="true">·</span>
          <span>Cifrado AES-256-GCM</span>
          <span aria-hidden="true">·</span>
          <span>Autenticación local sin nube obligatoria</span>
        </div>

        <button
          type="button"
          onClick={onToggleTheme}
          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
        >
          {darkMode ? 'Tema claro' : 'Tema oscuro'}
        </button>
      </header>

      {/* Main Centered Split Desktop Workspace */}
      <main className="flex-1 flex items-center justify-center px-6 py-10 lg:px-12">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Architectural Specification Column */}
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-3">
              <p className="text-xs font-medium text-blue-700 dark:text-blue-400">
                Arquitectura de conocimiento cero en el dispositivo
              </p>
              <h1 className="text-3xl lg:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
                Protección local y sincronización cifrada extremo a extremo
              </h1>
              <p className="text-sm lg:text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-xl">
                Cada archivo y credencial de nube se cifra en su equipo con AES-256-GCM antes de
                guardarse en disco o enviarse a AWS S3, Google Drive, MEGA, OneDrive, Box, Dropbox o
                TeraBox.
              </p>
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-6 space-y-5">
              <div className="flex items-start gap-3.5">
                <div className="mt-0.5 w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0 text-slate-700 dark:text-slate-300">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Cifrado de sobre con derivación scrypt
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                    Su contraseña maestra nunca se almacena en texto plano. Protege una clave DEK
                    aleatoria de 256 bits que vive únicamente en memoria volátil durante la sesión.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5">
                <div className="mt-0.5 w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0 text-slate-700 dark:text-slate-300">
                  <HardDrive className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Paquetes verificables .bsk con etiqueta GCM y SHA-256
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                    Cada copia de seguridad incluye vector de inicialización único de 96 bits,
                    etiqueta de autenticación GCM y resumen SHA-256 contra manipulaciones.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3.5">
                <div className="mt-0.5 w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0 text-slate-700 dark:text-slate-300">
                  <Monitor className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Listo para escritorio Windows con Electron
                  </h2>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                    Integración en la bandeja del sistema, notificaciones nativas, inicio automático
                    y bloqueo por inactividad configurables desde el panel.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Right Auth / First-Run Claim Panel */}
          <div className="lg:col-span-6">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 sm:p-8">
              {pendingSession ? (
                <div className="space-y-6">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 text-xs font-semibold">
                      <ShieldCheck className="w-4 h-4" />
                      <span>Bóveda AES-256 inicializada correctamente</span>
                    </div>
                    <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                      Guarde su clave de recuperación local
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      Esta clave de emergencia solo se muestra una vez. Si olvida su contraseña
                      maestra, podrá desbloquear su bóveda local con este código.
                    </p>
                  </div>

                  <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                    <p className="text-xs text-slate-500 dark:text-slate-400 mb-2">
                      Clave de recuperación (128 bits)
                    </p>
                    <p className="font-mono text-sm sm:text-base font-semibold tracking-wider text-slate-900 dark:text-white break-all tabular-nums">
                      {pendingSession.recoveryKey}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleCopyRecovery}
                      className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
                    >
                      {copiedRecovery ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedRecovery ? 'Copiada' : 'Copiar clave'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadRecovery}
                      className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Descargar .txt
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onAuthenticated(pendingSession.token, pendingSession.state)}
                    className="w-full py-2.5 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold transition-colors"
                  >
                    Continuar al panel de control
                  </button>
                </div>
              ) : isFirstRun ? (
                <form onSubmit={handleSetup} className="space-y-5">
                  <div className="space-y-1">
                    <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                      Configuración inicial de bóveda local
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Cree su credencial maestra para cifrar la configuración y los paquetes locales
                      en este equipo.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label htmlFor="device-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Nombre del equipo
                      </label>
                      <input
                        id="device-name"
                        type="text"
                        required
                        value={deviceName}
                        onChange={(e) => setDeviceName(e.target.value)}
                        placeholder="Ej. Workstation-Win11"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="owner-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Propietario local
                      </label>
                      <input
                        id="owner-name"
                        type="text"
                        required
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        placeholder="Ej. Carlos Mendoza"
                        className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="setup-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Contraseña maestra (AES-256)
                    </label>
                    <div className="relative">
                      <input
                        id="setup-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={10}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Mínimo 10 caracteres combinando letras y símbolos"
                        className="w-full pl-3.5 pr-10 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-1">
                      <div className="flex-1 grid grid-cols-5 gap-1">
                        {[1, 2, 3, 4, 5].map((lvl) => (
                          <div
                            key={lvl}
                            className={`h-1.5 rounded-full transition-colors ${
                              strength.score >= lvl ? strength.colorClass : 'bg-slate-200 dark:bg-slate-800'
                            }`}
                          />
                        ))}
                      </div>
                      <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {strength.label}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="confirm-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Confirmar contraseña maestra
                    </label>
                    <input
                      id="confirm-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={10}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Repita su contraseña maestra"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                    />
                  </div>

                  {error && (
                    <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <Lock className="w-4 h-4" />
                    {submitting ? 'Derivando clave AES-256…' : 'Crear bóveda cifrada'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleLogin} className="space-y-5">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>{authMeta.deviceName || 'Estación Windows Local'}</span>
                      {authMeta.ownerName && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{authMeta.ownerName}</span>
                        </>
                      )}
                    </div>
                    <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                      Desbloquear bóveda local
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Ingrese su contraseña maestra o clave de recuperación para descifrar la sesión
                      en memoria.
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="unlock-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Contraseña maestra o clave de recuperación
                    </label>
                    <div className="relative">
                      <input
                        id="unlock-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoFocus
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••••••"
                        className="w-full pl-3.5 pr-10 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/30 focus:border-blue-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {error && (
                    <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                      {error}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <Lock className="w-4 h-4" />
                    {submitting ? 'Verificando clave scrypt…' : 'Desbloquear bóveda'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
