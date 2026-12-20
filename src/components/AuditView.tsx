import React, { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { formatDateTime } from '../lib/api.ts';
import type { AuditLogEntry } from '../types.ts';

interface AuditViewProps {
  logs: AuditLogEntry[];
}

const CATEGORY_LABELS: Record<AuditLogEntry['category'], string> = {
  auth: 'Seguridad',
  backup: 'Respaldos',
  crypto: 'Cifrado',
  cloud: 'Nube',
  desktop: 'Escritorio',
};

const SEVERITY_STYLES: Record<AuditLogEntry['severity'], { text: string; label: string }> = {
  info: { text: 'text-slate-600 dark:text-slate-400', label: 'Info' },
  success: { text: 'text-emerald-700 dark:text-emerald-400', label: 'Correcto' },
  warning: { text: 'text-amber-700 dark:text-amber-400', label: 'Aviso' },
  error: { text: 'text-red-700 dark:text-red-400', label: 'Error' },
};

export const AuditView: React.FC<AuditViewProps> = ({ logs }) => {
  const [category, setCategory] = useState<'all' | AuditLogEntry['category']>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    return logs.filter((entry) => {
      if (category !== 'all' && entry.category !== category) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          entry.action.toLowerCase().includes(q) ||
          entry.details.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [logs, category, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar en el registro de auditoría…"
            className="w-full pl-9 pr-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
          />
        </div>

        <div className="inline-flex flex-wrap items-center p-1 bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
          {(
            [
              ['all', 'Todo'],
              ['auth', 'Seguridad'],
              ['backup', 'Respaldos'],
              ['crypto', 'Cifrado'],
              ['cloud', 'Nube'],
              ['desktop', 'Escritorio'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setCategory(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                category === key
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            No hay eventos que coincidan con el filtro seleccionado.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                  <th className="py-3 px-6">Fecha y hora</th>
                  <th className="py-3 px-4">Módulo</th>
                  <th className="py-3 px-4">Estado</th>
                  <th className="py-3 px-6">Evento y detalle</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filtered.map((entry) => {
                  const sev = SEVERITY_STYLES[entry.severity];
                  return (
                    <tr
                      key={entry.id}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-6 font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {formatDateTime(entry.timestamp)}
                      </td>
                      <td className="py-3 px-4 text-xs font-medium text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {CATEGORY_LABELS[entry.category]}
                      </td>
                      <td className={`py-3 px-4 text-xs font-medium whitespace-nowrap ${sev.text}`}>
                        {sev.label}
                      </td>
                      <td className="py-3 px-6">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          {entry.action}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {entry.details}
                        </p>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
