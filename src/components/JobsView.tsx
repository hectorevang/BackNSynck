import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  FolderOpen,
  Pause,
  Play,
  Plus,
  Search,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { formatBytes, formatDateTime } from '../lib/api.ts';
import type { BackSynckState, ScheduleFrequency } from '../types.ts';
import { SCHEDULE_LABELS } from '../types.ts';

interface JobsViewProps {
  state: BackSynckState;
  showCreateModal: boolean;
  onOpenCreateModal: () => void;
  onCloseCreateModal: () => void;
  onCreateJob: (payload: {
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
  }) => Promise<void>;
  onRunJob: (jobId: string) => void;
  onToggleJob: (jobId: string) => void;
  onDeleteJob: (jobId: string) => void;
}

export const JobsView: React.FC<JobsViewProps> = ({
  state,
  showCreateModal,
  onOpenCreateModal,
  onCloseCreateModal,
  onCreateJob,
  onRunJob,
  onToggleJob,
  onDeleteJob,
}) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<'all' | 'enabled' | 'paused'>('all');

  // Create form state
  const [name, setName] = useState('');
  const [jobType, setJobType] = useState<'standard' | 'photo_library'>('standard');
  const [pathsText, setPathsText] = useState('C:\\Users\\Documentos\\Proyectos');
  const [selectedDestIds, setSelectedDestIds] = useState<string[]>(['dest-local-primary']);
  const [schedule, setSchedule] = useState<ScheduleFrequency>('daily');
  const [scheduleTime, setScheduleTime] = useState('22:00');
  const [compression, setCompression] = useState(true);
  const [folderCompression, setFolderCompression] = useState(true);
  const [generateThumbnails, setGenerateThumbnails] = useState(true);
  const [thumbnailMaxKb, setThumbnailMaxKb] = useState(100);
  const [retentionDays, setRetentionDays] = useState(30);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const filteredJobs = useMemo(() => {
    return state.jobs.filter((job) => {
      if (filter === 'enabled' && !job.enabled) return false;
      if (filter === 'paused' && job.enabled) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          job.name.toLowerCase().includes(q) ||
          job.sourceLabel.toLowerCase().includes(q) ||
          job.sourcePaths.some((p) => p.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [state.jobs, filter, search]);

  const toggleDestSelection = (id: string) => {
    setSelectedDestIds((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((item) => item !== id) : prev) : [...prev, id],
    );
  };

  const handleElectronFolderPick = async () => {
    if (!window.backsynckDesktop?.selectFolder) return;
    const result = await window.backsynckDesktop.selectFolder();
    if (!result.canceled && result.paths.length > 0) {
      setPathsText((prev) => {
        const existing = prev
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        return Array.from(new Set([...existing, ...result.paths])).join('\n');
      });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const paths = pathsText
      .split('\n')
      .map((p) => p.trim())
      .filter(Boolean);

    if (name.trim().length < 2) {
      setFormError('Ingrese un nombre descriptivo para la tarea.');
      return;
    }
    if (paths.length === 0) {
      setFormError('Especifique al menos una carpeta o archivo de origen.');
      return;
    }

    setSubmitting(true);
    try {
      await onCreateJob({
        name: name.trim(),
        jobType,
        sourceLabel: paths[0],
        sourcePaths: paths,
        destinationIds: selectedDestIds,
        schedule,
        scheduleTime,
        compression,
        folderCompression: jobType === 'photo_library' ? folderCompression : false,
        generateThumbnails: jobType === 'photo_library' ? generateThumbnails : false,
        thumbnailMaxKb: jobType === 'photo_library' ? thumbnailMaxKb : undefined,
        retentionDays,
      });
      setName('');
      setJobType('standard');
      setPathsText('C:\\Users\\Documentos\\Proyectos');
      setSelectedDestIds(['dest-local-primary']);
      onCloseCreateModal();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'No se pudo crear la tarea.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Toolbar: Search + Segmented Status Filter + Primary Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar tarea o ruta de origen…"
              className="w-full pl-9 pr-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/25 focus:border-blue-600"
            />
          </div>

          <div className="inline-flex items-center p-1 bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
            {(
              [
                ['all', 'Todas'],
                ['enabled', 'Activas'],
                ['paused', 'Pausadas'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filter === key
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenCreateModal}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 text-white transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Nueva tarea automática
        </button>
      </div>

      {/* High-Density Jobs Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {filteredJobs.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-2">
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              No hay tareas que coincidan con el filtro
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Cree una nueva política de respaldo automático con cifrado AES-256-GCM.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                  <th className="py-3 px-6">Tarea y rutas de origen</th>
                  <th className="py-3 px-4">Destinos</th>
                  <th className="py-3 px-4">Programación</th>
                  <th className="py-3 px-4">Último estado</th>
                  <th className="py-3 px-4 text-right">Último volumen</th>
                  <th className="py-3 px-6 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filteredJobs.map((job) => {
                  const destNames = job.destinationIds
                    .map((id) => state.destinations.find((d) => d.id === id)?.name)
                    .filter(Boolean);
                  const isRunning = state.activeRuns.some(
                    (r) => r.jobId === job.id && r.stage !== 'completed' && r.stage !== 'failed',
                  );

                  return (
                    <tr
                      key={job.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-6">
                        <p className="font-medium text-slate-900 dark:text-white">{job.name}</p>
                        <p className="font-mono text-xs text-slate-500 dark:text-slate-400 truncate max-w-[300px]">
                          {job.sourcePaths.join(' · ')}
                        </p>
                        <p className="text-xs text-slate-400 dark:text-slate-500 mt-0.5">
                          AES-256-GCM ·{' '}
                          {job.jobType === 'photo_library'
                            ? `Biblioteca RAW · ${job.folderCompression ? 'Compresión por carpeta' : 'Por archivo'}${job.generateThumbnails ? ` · Miniaturas ≤ ${job.thumbnailMaxKb || 100} KB` : ''}`
                            : job.compression
                              ? 'Compresión Gzip'
                              : 'Sin compresión'}{' '}
                          · Retención {job.retentionDays} días
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-300">
                        {destNames.length > 0 ? destNames.join(' · ') : 'Bóveda local'}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                          {SCHEDULE_LABELS[job.schedule]}
                          {job.schedule !== 'manual' && ` (${job.scheduleTime})`}
                        </p>
                        <p className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                          {job.enabled
                            ? `Próximo: ${formatDateTime(job.nextRunAt)}`
                            : 'Automatización pausada'}
                        </p>
                      </td>
                      <td className="py-3.5 px-4">
                        {isRunning ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 dark:text-blue-400 whitespace-nowrap">
                            <Clock className="w-3.5 h-3.5" />
                            En ejecución
                          </span>
                        ) : job.lastStatus === 'success' ? (
                          <div>
                            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Completado ({job.totalRuns})
                            </span>
                            <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                              {formatDateTime(job.lastRunAt)}
                            </p>
                          </div>
                        ) : job.lastStatus === 'error' ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400 whitespace-nowrap">
                            <XCircle className="w-3.5 h-3.5" />
                            Con errores
                          </span>
                        ) : (
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Pendiente
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
                        {job.lastSizeBytes > 0 ? formatBytes(job.lastSizeBytes) : '—'}
                      </td>
                      <td className="py-3.5 px-6 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isRunning}
                            onClick={() => onRunJob(job.id)}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                          >
                            <Play className="w-3 h-3" />
                            Ejecutar
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleJob(job.id)}
                            title={job.enabled ? 'Pausar automatización' : 'Reanudar automatización'}
                            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                          >
                            {job.enabled ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteJob(job.id)}
                            title="Eliminar tarea"
                            className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Backup Job Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-job-title"
        >
          <div className="w-full max-w-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 id="create-job-title" className="text-base font-semibold text-slate-900 dark:text-white">
                Crear tarea de respaldo cifrado
              </h2>
              <button
                type="button"
                onClick={onCloseCreateModal}
                aria-label="Cerrar"
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Tipo de respaldo
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setJobType('standard')}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border text-left transition-colors ${
                      jobType === 'standard'
                        ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Documentos y sistema
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setJobType('photo_library');
                      if (pathsText === 'C:\\Users\\Documentos\\Proyectos') {
                        setPathsText('D:\\Fotografia\\Nikon-NEF\nD:\\Fotografia\\Sony-ARW\nD:\\Fotografia\\DJI-DNG');
                      }
                    }}
                    className={`px-3 py-2 text-xs font-medium rounded-lg border text-left transition-colors ${
                      jobType === 'photo_library'
                        ? 'border-blue-600 bg-blue-50/60 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200'
                        : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Biblioteca fotográfica RAW
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="job-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nombre de la tarea
                </label>
                <input
                  id="job-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej. Contabilidad y Facturas 2026"
                  className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/25 focus:border-blue-600"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="job-paths" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Rutas de carpetas de origen (una por línea)
                  </label>
                  {window.backsynckDesktop?.isElectron && (
                    <button
                      type="button"
                      onClick={handleElectronFolderPick}
                      className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-blue-400 hover:underline"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Examinar en Windows
                    </button>
                  )}
                </div>
                <textarea
                  id="job-paths"
                  rows={3}
                  required
                  value={pathsText}
                  onChange={(e) => setPathsText(e.target.value)}
                  className="w-full px-3.5 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600/25 focus:border-blue-600"
                />
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Destinos de replicación (estrategia local + nube)
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {state.destinations.map((dest) => {
                    const checked = selectedDestIds.includes(dest.id);
                    return (
                      <label
                        key={dest.id}
                        className={`flex items-center gap-2.5 p-2.5 rounded-lg border text-xs cursor-pointer transition-colors ${
                          checked
                            ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30 text-slate-900 dark:text-white'
                            : 'border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleDestSelection(dest.id)}
                          className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                        />
                        <span className="truncate font-medium">{dest.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label htmlFor="job-schedule" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Frecuencia
                  </label>
                  <select
                    id="job-schedule"
                    value={schedule}
                    onChange={(e) => setSchedule(e.target.value as ScheduleFrequency)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="hourly">Cada hora</option>
                    <option value="every_6h">Cada 6 horas</option>
                    <option value="daily">Diario</option>
                    <option value="weekly">Semanal</option>
                    <option value="manual">Manual</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="job-time" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Hora (24h)
                  </label>
                  <input
                    id="job-time"
                    type="time"
                    value={scheduleTime}
                    onChange={(e) => setScheduleTime(e.target.value)}
                    disabled={schedule === 'manual'}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white disabled:opacity-50"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="job-retention" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Retención (días)
                  </label>
                  <input
                    id="job-retention"
                    type="number"
                    min={1}
                    max={3650}
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(Number(e.target.value) || 30)}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2.5 pt-1 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={compression}
                  onChange={(e) => setCompression(e.target.checked)}
                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                />
                <span>Comprimir con Gzip antes de cifrar con AES-256-GCM</span>
              </label>

              {jobType === 'photo_library' && (
                <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Opciones de biblioteca RAW (Nikon, Sony, DJI, Panasonic)
                  </p>
                  <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={folderCompression}
                      onChange={(e) => setFolderCompression(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    <span>Comprimir a nivel de carpeta sólida (.tar.gz) para ahorrar espacio</span>
                  </label>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={generateThumbnails}
                        onChange={(e) => setGenerateThumbnails(e.target.checked)}
                        className="rounded border-slate-300 text-blue-700"
                      />
                      <span>Generar miniaturas cifradas de vista rápida</span>
                    </label>
                    {generateThumbnails && (
                      <select
                        aria-label="Límite KB miniatura"
                        value={thumbnailMaxKb}
                        onChange={(e) => setThumbnailMaxKb(Number(e.target.value))}
                        className="px-2.5 py-1 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                      >
                        <option value={100}>≤ 100 KB</option>
                        <option value={75}>≤ 75 KB</option>
                        <option value={50}>≤ 50 KB</option>
                      </select>
                    )}
                  </div>
                </div>
              )}

              {formError && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {formError}
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={onCloseCreateModal}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white"
                >
                  {submitting ? 'Guardando…' : 'Guardar tarea'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
