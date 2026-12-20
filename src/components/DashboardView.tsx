import React from 'react';
import {
  CheckCircle2,
  Download,
  Play,
  ShieldCheck,
  Upload,
  XCircle,
} from 'lucide-react';
import { formatBytes, formatDateTime } from '../lib/api.ts';
import type { BackSynckState, EncryptedSnapshot, NavSection } from '../types.ts';
import { SCHEDULE_LABELS } from '../types.ts';
import { ThroughputChart } from './ThroughputChart.tsx';

interface DashboardViewProps {
  state: BackSynckState;
  sseConnected: boolean;
  onRunJob: (jobId: string) => void;
  onVerifySnapshot: (snapshotId: string) => void;
  onDownloadSnapshot: (snapshot: EncryptedSnapshot) => void;
  onNavigate: (section: NavSection) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  state,
  sseConnected,
  onRunJob,
  onVerifySnapshot,
  onDownloadSnapshot,
  onNavigate,
}) => {
  const { summary, activeRuns, throughputHistory, jobs, snapshots } = state;

  return (
    <div className="space-y-6">
      {/* 4-Column KPI Strip — Flat single-elevation hairline grid */}
      <section
        aria-label="Resumen de copias de seguridad"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800"
      >
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Volumen cifrado local
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
            {formatBytes(summary.totalEncryptedBytes)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            Original: {formatBytes(summary.totalOriginalBytes)} · {summary.encryptionStandard}
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Instantáneas verificadas
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
            {summary.verifiedCount}
            <span className="text-sm font-normal text-slate-400 dark:text-slate-500">
              {' '}/ {summary.snapshotCount}
            </span>
          </p>
          <p className="mt-1.5 text-xs text-emerald-700 dark:text-emerald-400">
            Integridad GCM y SHA-256 activa
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Automatizaciones activas
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
            {summary.activeJobsCount}
            <span className="text-sm font-normal text-slate-400 dark:text-slate-500">
              {' '}/ {jobs.length}
            </span>
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Planificador local en segundo plano
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Destinos conectados
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
            {summary.connectedDestinationsCount}
            <span className="text-sm font-normal text-slate-400 dark:text-slate-500">
              {' '}/ {state.destinations.length}
            </span>
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Local y nube cifrada E2E
          </p>
        </div>
      </section>

      {/* Real-Time Monitor + Active Operations Split */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Monitor de cifrado en tiempo real
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Telemetría en vivo del motor AES-256-GCM y compresión Gzip
              </p>
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span
                className={`w-2 h-2 rounded-full ${
                  sseConnected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
                aria-hidden="true"
              />
              <span className="text-slate-600 dark:text-slate-300">
                {sseConnected ? 'Canal en vivo conectado' : 'Reconectando canal…'}
              </span>
            </div>
          </div>

          <ThroughputChart data={throughputHistory} />
        </div>

        <div className="xl:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col">
          <div className="flex items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Ejecuciones en curso
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Progreso por etapa criptográfica
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('vault')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Cifrar archivo
            </button>
          </div>

          {activeRuns.length > 0 ? (
            <div className="space-y-4 flex-1">
              {activeRuns.map((run) => (
                <div
                  key={run.runId}
                  className="py-3 border-t border-slate-100 dark:border-slate-800 first:border-t-0 first:pt-0 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      {run.jobName}
                    </span>
                    <span className="font-mono text-xs font-semibold text-blue-700 dark:text-blue-400 tabular-nums shrink-0">
                      {run.progress}%
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        run.stage === 'failed'
                          ? 'bg-red-600'
                          : run.stage === 'completed'
                            ? 'bg-emerald-600'
                            : 'bg-blue-600'
                      }`}
                      style={{ width: `${run.progress}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="truncate">{run.stageLabel}</span>
                    <span className="font-mono tabular-nums shrink-0">
                      {run.throughputMbps > 0 ? `${run.throughputMbps.toFixed(1)} MB/s` : 'Verificado'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="flex-1 flex flex-col justify-between">
              <div className="py-4 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                No hay transferencias activas en este instante. Puede lanzar cualquiera de sus
                tareas programadas para observar el cifrado AES-256-GCM en vivo.
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
                {jobs.slice(0, 3).map((job) => (
                  <div key={job.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {job.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {SCHEDULE_LABELS[job.schedule]} · Próximo: {formatDateTime(job.nextRunAt)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRunJob(job.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Play className="w-3 h-3" />
                      Ejecutar
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Recent Encrypted Snapshots Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Últimos paquetes cifrados (.bsk)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Almacenados en disco local con encabezado BSK1, vector IV único y etiqueta GCM
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('vault')}
            className="text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0"
          >
            Ver bóveda completa
          </button>
        </div>

        {snapshots.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-3">
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Aún no se han generado paquetes cifrados
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Ejecute una tarea de respaldo arriba o suba un archivo directo a la bóveda para crear
              su primer paquete cifrado con AES-256-GCM en el dispositivo.
            </p>
            <div className="pt-2 flex items-center justify-center gap-3">
              {jobs[0] && (
                <button
                  type="button"
                  onClick={() => onRunJob(jobs[0].id)}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 text-white transition-colors whitespace-nowrap"
                >
                  Ejecutar primer respaldo
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('vault')}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                Cifrar archivo local
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                  <th className="py-3 px-6">Archivo / Paquete</th>
                  <th className="py-3 px-4">Origen</th>
                  <th className="py-3 px-4 text-right">Cifrado</th>
                  <th className="py-3 px-4">Integridad</th>
                  <th className="py-3 px-4">Fecha</th>
                  <th className="py-3 px-6 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {snapshots.slice(0, 6).map((snap) => (
                  <tr
                    key={snap.id}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-6">
                      <p className="font-medium text-slate-900 dark:text-white truncate max-w-[260px]">
                        {snap.originalName}
                      </p>
                      <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {snap.packageFile} · SHA-256 {snap.sha256Encrypted.slice(0, 10)}…
                      </p>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {snap.jobName}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
                      {formatBytes(snap.encryptedSizeBytes)}
                    </td>
                    <td className="py-3 px-4">
                      {snap.verificationStatus === 'verified' ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Verificado
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400 whitespace-nowrap">
                          <XCircle className="w-3.5 h-3.5" />
                          Revisar
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {formatDateTime(snap.createdAt)}
                    </td>
                    <td className="py-3 px-6 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onVerifySnapshot(snap.id)}
                          title="Verificar integridad AES-256-GCM y SHA-256"
                          className="p-1.5 rounded-md text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          <ShieldCheck className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownloadSnapshot(snap)}
                          title="Descifrar y descargar archivo original"
                          className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Download className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
