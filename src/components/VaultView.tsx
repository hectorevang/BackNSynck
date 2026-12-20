import React, { useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  KeyRound,
  Lock,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { fileToBase64, formatBytes, formatDateTime } from '../lib/api.ts';
import type { BackSynckState, EncryptedSnapshot } from '../types.ts';

interface VaultViewProps {
  state: BackSynckState;
  onEncryptUpload: (payload: {
    fileName: string;
    mimeType: string;
    contentBase64: string;
    destinationIds: string[];
    compress: boolean;
  }) => Promise<void>;
  onVerifySnapshot: (id: string) => Promise<void>;
  onDownloadSnapshot: (snapshot: EncryptedSnapshot) => Promise<void>;
  onDeleteSnapshot: (id: string) => Promise<void>;
  onRotatePassword: (currentPassword: string, newPassword: string) => Promise<void>;
}

export const VaultView: React.FC<VaultViewProps> = ({
  state,
  onEncryptUpload,
  onVerifySnapshot,
  onDownloadSnapshot,
  onDeleteSnapshot,
  onRotatePassword,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [compressUpload, setCompressUpload] = useState(true);
  const [selectedDestId, setSelectedDestId] = useState('dest-local-primary');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);

  // Rotate password state
  const [currentPwd, setCurrentPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmNewPwd, setConfirmNewPwd] = useState('');
  const [pwdStatus, setPwdStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [rotating, setRotating] = useState(false);

  const filteredSnapshots = useMemo(() => {
    if (!search.trim()) return state.snapshots;
    const q = search.toLowerCase();
    return state.snapshots.filter(
      (s) =>
        s.originalName.toLowerCase().includes(q) ||
        s.packageFile.toLowerCase().includes(q) ||
        s.jobName.toLowerCase().includes(q) ||
        s.sha256Encrypted.toLowerCase().includes(q),
    );
  }, [state.snapshots, search]);

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    if (file.size > 15 * 1024 * 1024) {
      setUploadError('El archivo supera el máximo de 15 MB para cifrado directo.');
      return;
    }

    setUploading(true);
    try {
      const contentBase64 = await fileToBase64(file);
      await onEncryptUpload({
        fileName: file.name,
        mimeType: file.type || 'application/octet-stream',
        contentBase64,
        destinationIds: [selectedDestId],
        compress: compressUpload,
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Error al cifrar el archivo.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleVerify = async (id: string) => {
    setVerifyingId(id);
    try {
      await onVerifySnapshot(id);
    } finally {
      setVerifyingId(null);
    }
  };

  const handleRotateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdStatus(null);
    if (newPwd.length < 10) {
      setPwdStatus({ type: 'err', text: 'La nueva contraseña debe tener al menos 10 caracteres.' });
      return;
    }
    if (newPwd !== confirmNewPwd) {
      setPwdStatus({ type: 'err', text: 'La confirmación no coincide con la nueva contraseña.' });
      return;
    }
    setRotating(true);
    try {
      await onRotatePassword(currentPwd, newPwd);
      setCurrentPwd('');
      setNewPwd('');
      setConfirmNewPwd('');
      setPwdStatus({
        type: 'ok',
        text: 'Contraseña maestra actualizada. La clave DEK de 256 bits fue re-envuelta sin afectar los paquetes.',
      });
    } catch (err) {
      setPwdStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'No se pudo cambiar la contraseña.',
      });
    } finally {
      setRotating(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Direct File Encryption Panel */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-1 max-w-xl">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Cifrar y resguardar archivo real en bóveda AES-256-GCM
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Seleccione cualquier archivo de su equipo para comprimirlo, cifrarlo en el servidor
              local con un vector IV aleatorio de 96 bits y generar un paquete binario verificable{' '}
              <span className="font-mono">.bsk</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Destino del archivo cifrado"
              value={selectedDestId}
              onChange={(e) => setSelectedDestId(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200"
            >
              {state.destinations.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={compressUpload}
                onChange={(e) => setCompressUpload(e.target.checked)}
                className="rounded border-slate-300 text-blue-700"
              />
              Compresión Gzip
            </label>

            <input
              ref={fileInputRef}
              type="file"
              onChange={(e) => handleFileSelected(e.target.files?.[0])}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Cifrando AES-256…' : 'Seleccionar y cifrar archivo'}
            </button>
          </div>
        </div>

        {uploadError && (
          <div role="alert" className="mt-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {uploadError}
          </div>
        )}
      </section>

      {/* Encrypted Snapshots Registry */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Registro criptográfico de paquetes (.bsk)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {state.snapshots.length} paquete(s) · {formatBytes(state.summary.totalEncryptedBytes)} ocupados
            </p>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar por archivo o SHA-256…"
              className="w-full pl-9 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {filteredSnapshots.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            No se encontraron paquetes cifrados en la bóveda local.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filteredSnapshots.map((snap) => {
              const isExpanded = expandedId === snap.id;
              return (
                <div key={snap.id} className="px-6 py-4">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <Lock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                          {snap.originalName}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        <span>{snap.packageFile}</span>
                        <span aria-hidden="true">·</span>
                        <span>Original {formatBytes(snap.originalSizeBytes)}</span>
                        <span aria-hidden="true">·</span>
                        <span>Cifrado {formatBytes(snap.encryptedSizeBytes)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatDateTime(snap.createdAt)}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {snap.verificationStatus === 'verified' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 mr-2">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Verificado
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400 mr-2">
                          <XCircle className="w-3.5 h-3.5" />
                          Alterado
                        </span>
                      )}

                      <button
                        type="button"
                        disabled={verifyingId === snap.id}
                        onClick={() => handleVerify(snap.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        {verifyingId === snap.id ? 'Verificando…' : 'Verificar'}
                      </button>

                      <button
                        type="button"
                        onClick={() => onDownloadSnapshot(snap)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Descifrar
                      </button>

                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : snap.id)}
                        aria-label="Ver detalles criptográficos"
                        className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => onDeleteSnapshot(snap.id)}
                        aria-label="Eliminar paquete"
                        className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
                      <div>
                        <span className="text-slate-400 block font-sans mb-0.5">Algoritmo y IV (96 bits)</span>
                        <span className="text-slate-800 dark:text-slate-200 break-all">
                          {snap.algorithm} · IV {snap.ivHex}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block font-sans mb-0.5">Etiqueta GCM Auth Tag (128 bits)</span>
                        <span className="text-slate-800 dark:text-slate-200 break-all">{snap.authTagHex}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block font-sans mb-0.5">SHA-256 original</span>
                        <span className="text-slate-800 dark:text-slate-200 break-all">{snap.sha256Original}</span>
                      </div>
                      <div>
                        <span className="text-slate-400 block font-sans mb-0.5">SHA-256 paquete .bsk</span>
                        <span className="text-slate-800 dark:text-slate-200 break-all">{snap.sha256Encrypted}</span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Master Password Rotation */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex items-start gap-3 mb-5">
          <KeyRound className="w-4 h-4 text-slate-600 dark:text-slate-300 mt-0.5 shrink-0" />
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Rotación de contraseña maestra local
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Re-envuelve la clave DEK de 256 bits con una nueva sal scrypt sin necesidad de
              re-cifrar sus copias almacenadas.
            </p>
          </div>
        </div>

        <form onSubmit={handleRotateSubmit} className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div className="space-y-1.5">
            <label htmlFor="cur-pwd" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Contraseña actual
            </label>
            <input
              id="cur-pwd"
              type="password"
              required
              value={currentPwd}
              onChange={(e) => setCurrentPwd(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="new-pwd" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Nueva contraseña (mín. 10)
            </label>
            <input
              id="new-pwd"
              type="password"
              required
              minLength={10}
              value={newPwd}
              onChange={(e) => setNewPwd(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="cnf-pwd" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Confirmar nueva
            </label>
            <input
              id="cnf-pwd"
              type="password"
              required
              minLength={10}
              value={confirmNewPwd}
              onChange={(e) => setConfirmNewPwd(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
            />
          </div>
          <button
            type="submit"
            disabled={rotating}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-700 hover:bg-slate-800 dark:hover:bg-blue-800 disabled:opacity-60 text-white transition-colors whitespace-nowrap"
          >
            {rotating ? 'Actualizando…' : 'Rotar contraseña'}
          </button>
        </form>

        {pwdStatus && (
          <p
            role="status"
            className={`mt-3 text-xs ${
              pwdStatus.type === 'ok'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-700 dark:text-red-400'
            }`}
          >
            {pwdStatus.text}
          </p>
        )}
      </section>
    </div>
  );
};
