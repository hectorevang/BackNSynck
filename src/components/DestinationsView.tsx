import React, { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  HardDrive,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { formatBytes, formatDateTime } from '../lib/api.ts';
import type { BackSynckState, CloudProviderType } from '../types.ts';
import { CLOUD_PROVIDERS, getProviderLabel } from '../types.ts';

interface DestinationsViewProps {
  state: BackSynckState;
  onCreateDestination: (payload: {
    name: string;
    provider: CloudProviderType;
    quotaLimitGb?: number;
    config: Record<string, string | undefined>;
  }) => Promise<void>;
  onTestDestination: (id: string) => Promise<void>;
  onDeleteDestination: (id: string) => Promise<void>;
}

export const DestinationsView: React.FC<DestinationsViewProps> = ({
  state,
  onCreateDestination,
  onTestDestination,
  onDeleteDestination,
}) => {
  const [selectedProvider, setSelectedProvider] = useState<CloudProviderType | null>(null);
  const [testingId, setTestingId] = useState<string | null>(null);

  // Modal fields
  const [name, setName] = useState('');
  const [bucket, setBucket] = useState('');
  const [region, setRegion] = useState('us-east-1');
  const [endpoint, setEndpoint] = useState('');
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [accountEmail, setAccountEmail] = useState('');
  const [oauthToken, setOauthToken] = useState('');
  const [apiPassword, setApiPassword] = useState('');
  const [folderPath, setFolderPath] = useState('/BackSynck-Vault');
  const [quotaLimitGb, setQuotaLimitGb] = useState('100');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openProviderForm = (provider: CloudProviderType) => {
    setSelectedProvider(provider);
    setError(null);
    const meta = CLOUD_PROVIDERS.find((p) => p.id === provider);
    setName(meta ? `${meta.label} — Principal` : 'Nuevo destino');
    setBucket('');
    setRegion('us-east-1');
    setEndpoint(provider === 's3_compatible' ? 'https://s3.us-west-004.backblazeb2.com' : '');
    setAccessKeyId('');
    setSecretAccessKey('');
    setAccountEmail('');
    setOauthToken('');
    setApiPassword('');
    setFolderPath(provider === 'local' ? 'D:\\BackSynck-LocalVault' : '/BackSynck-Cifrado');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProvider) return;
    setError(null);
    setSubmitting(true);

    try {
      await onCreateDestination({
        name: name.trim(),
        provider: selectedProvider,
        quotaLimitGb: Number(quotaLimitGb) > 0 ? Number(quotaLimitGb) : undefined,
        config: {
          bucket: bucket.trim() || undefined,
          region: region.trim() || undefined,
          endpoint: endpoint.trim() || undefined,
          accessKeyId: accessKeyId.trim() || undefined,
          secretAccessKey: secretAccessKey.trim() || undefined,
          accountEmail: accountEmail.trim() || undefined,
          oauthToken: oauthToken.trim() || undefined,
          apiPassword: apiPassword.trim() || undefined,
          folderPath: folderPath.trim() || undefined,
        },
      });
      setSelectedProvider(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar el destino.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTest = async (id: string) => {
    setTestingId(id);
    try {
      await onTestDestination(id);
    } finally {
      setTestingId(null);
    }
  };

  const isS3Like = selectedProvider === 'aws_s3' || selectedProvider === 's3_compatible';
  const isLocal = selectedProvider === 'local';
  const isMegaOrTera = selectedProvider === 'mega' || selectedProvider === 'terabox';

  return (
    <div className="space-y-8">
      {/* Configured Destinations Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Destinos configurados
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Todas las claves y tokens se cifran en reposo con AES-256-GCM dentro de la bóveda
              local
            </p>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {state.destinations.length} destino(s) registrados
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-3 px-6">Destino y proveedor</th>
                <th className="py-3 px-4">Ubicación / Credencial</th>
                <th className="py-3 px-4">Estado</th>
                <th className="py-3 px-4 text-right">Uso cifrado</th>
                <th className="py-3 px-6 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
              {state.destinations.map((dest) => (
                <tr
                  key={dest.id}
                  className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="py-3.5 px-6">
                    <div className="flex items-center gap-2.5">
                      {dest.provider === 'local' ? (
                        <HardDrive className="w-4 h-4 text-slate-500 shrink-0" />
                      ) : (
                        <Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      )}
                      <div>
                        <p className="font-medium text-slate-900 dark:text-white">{dest.name}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {getProviderLabel(dest.provider)} · Cifrado previo al envío
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3.5 px-4">
                    <p className="font-mono text-xs text-slate-700 dark:text-slate-300 truncate max-w-[260px]">
                      {dest.publicConfig.bucket
                        ? `s3://${dest.publicConfig.bucket} (${dest.publicConfig.region || 'us-east-1'})`
                        : dest.publicConfig.folderPath || dest.publicConfig.accountEmail || 'Configurado'}
                    </p>
                    {dest.publicConfig.maskedKeyPreview && (
                      <p className="font-mono text-[11px] text-slate-400 dark:text-slate-500 mt-0.5">
                        Clave en bóveda: {dest.publicConfig.maskedKeyPreview}
                      </p>
                    )}
                  </td>
                  <td className="py-3.5 px-4">
                    {dest.status === 'connected' ? (
                      <div>
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Conectado
                        </span>
                        <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate max-w-[240px]">
                          {dest.lastTestedAt ? formatDateTime(dest.lastTestedAt) : 'Verificado'}
                        </p>
                      </div>
                    ) : dest.status === 'error' ? (
                      <div>
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700 dark:text-red-400 whitespace-nowrap">
                          <XCircle className="w-3.5 h-3.5" />
                          Error
                        </span>
                        <p className="text-[11px] text-red-600/80 dark:text-red-400/80 truncate max-w-[240px]">
                          {dest.lastTestMessage}
                        </p>
                      </div>
                    ) : (
                      <span className="text-xs text-amber-700 dark:text-amber-400">
                        Sin verificar
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100">
                    {formatBytes(dest.quotaUsedBytes)}
                    {dest.quotaLimitBytes && (
                      <span className="text-slate-400 dark:text-slate-500">
                        {' '}/ {formatBytes(dest.quotaLimitBytes)}
                      </span>
                    )}
                  </td>
                  <td className="py-3.5 px-6 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={testingId === dest.id}
                        onClick={() => handleTest(dest.id)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3 h-3 ${testingId === dest.id ? 'animate-spin' : ''}`}
                        />
                        Probar
                      </button>
                      {dest.id !== 'dest-local-primary' && (
                        <button
                          type="button"
                          onClick={() => onDeleteDestination(dest.id)}
                          title="Eliminar destino y purgar credenciales"
                          className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Cloud & Local Provider Connector Directory */}
      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Conectar proveedor en la nube o unidad local
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Seleccione un servicio para configurar sincronización cifrada extremo a extremo
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {CLOUD_PROVIDERS.map((provider) => {
            const count = state.destinations.filter((d) => d.provider === provider.id).length;
            return (
              <div
                key={provider.id}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                      {provider.label}
                    </h3>
                    {count > 0 && (
                      <span className="text-xs font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                        {count} activo(s)
                      </span>
                    )}
                  </div>
                  <p className={`text-xs font-medium ${provider.accentText}`}>
                    {provider.protocol}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
                    {provider.description}
                  </p>
                </div>

                <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <Lock className="w-3 h-3" />
                    AES-256-GCM local
                  </span>
                  <button
                    type="button"
                    onClick={() => openProviderForm(provider.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Conectar
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Provider Connection Modal */}
      {selectedProvider && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="connect-provider-title"
        >
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h2 id="connect-provider-title" className="text-base font-semibold text-slate-900 dark:text-white">
                  Conectar {getProviderLabel(selectedProvider)}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Las credenciales se guardan cifradas en el archivo vault.enc local
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedProvider(null)}
                aria-label="Cerrar"
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              <div className="space-y-1.5">
                <label htmlFor="dest-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Alias del destino
                </label>
                <input
                  id="dest-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              {isLocal && (
                <div className="space-y-1.5">
                  <label htmlFor="dest-folder" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Ruta de unidad local, USB o NAS (SMB)
                  </label>
                  <input
                    id="dest-folder"
                    type="text"
                    required
                    value={folderPath}
                    onChange={(e) => setFolderPath(e.target.value)}
                    placeholder="D:\BackSynck-Vault o \\NAS-OFICINA\Backups"
                    className="w-full px-3.5 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>
              )}

              {isS3Like && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                      <label htmlFor="s3-bucket" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Nombre del Bucket
                      </label>
                      <input
                        id="s3-bucket"
                        type="text"
                        required
                        value={bucket}
                        onChange={(e) => setBucket(e.target.value)}
                        placeholder="mi-empresa-backsynck"
                        className="w-full px-3.5 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="s3-region" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Región
                      </label>
                      <input
                        id="s3-region"
                        type="text"
                        required
                        value={region}
                        onChange={(e) => setRegion(e.target.value)}
                        placeholder="us-east-1"
                        className="w-full px-3.5 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>

                  {selectedProvider === 's3_compatible' && (
                    <div className="space-y-1.5">
                      <label htmlFor="s3-endpoint" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Endpoint HTTPS
                      </label>
                      <input
                        id="s3-endpoint"
                        type="url"
                        required
                        value={endpoint}
                        onChange={(e) => setEndpoint(e.target.value)}
                        placeholder="https://s3.us-west-004.backblazeb2.com"
                        className="w-full px-3.5 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <label htmlFor="s3-ak" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Access Key ID
                    </label>
                    <input
                      id="s3-ak"
                      type="text"
                      required
                      value={accessKeyId}
                      onChange={(e) => setAccessKeyId(e.target.value)}
                      placeholder="AKIA…"
                      className="w-full px-3.5 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="s3-sk" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Secret Access Key
                    </label>
                    <input
                      id="s3-sk"
                      type="password"
                      required
                      value={secretAccessKey}
                      onChange={(e) => setSecretAccessKey(e.target.value)}
                      placeholder="••••••••••••••••••••••••"
                      className="w-full px-3.5 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>
                </>
              )}

              {!isLocal && !isS3Like && (
                <>
                  <div className="space-y-1.5">
                    <label htmlFor="cloud-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Cuenta o correo asociado
                    </label>
                    <input
                      id="cloud-email"
                      type="email"
                      required
                      value={accountEmail}
                      onChange={(e) => setAccountEmail(e.target.value)}
                      placeholder="usuario@empresa.com"
                      className="w-full px-3.5 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="cloud-secret" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {isMegaOrTera ? 'Clave API / Contraseña de aplicación' : 'Token OAuth / Clave de aplicación'}
                    </label>
                    <input
                      id="cloud-secret"
                      type="password"
                      required
                      value={isMegaOrTera ? apiPassword : oauthToken}
                      onChange={(e) =>
                        isMegaOrTera ? setApiPassword(e.target.value) : setOauthToken(e.target.value)
                      }
                      placeholder="••••••••••••••••••••••••"
                      className="w-full px-3.5 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="cloud-path" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Carpeta remota destino
                    </label>
                    <input
                      id="cloud-path"
                      type="text"
                      value={folderPath}
                      onChange={(e) => setFolderPath(e.target.value)}
                      placeholder="/BackSynck-Cifrado"
                      className="w-full px-3.5 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    />
                  </div>
                </>
              )}

              <div className="space-y-1.5">
                <label htmlFor="dest-quota" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Cuota de referencia (GB)
                </label>
                <input
                  id="dest-quota"
                  type="number"
                  min={1}
                  max={100000}
                  value={quotaLimitGb}
                  onChange={(e) => setQuotaLimitGb(e.target.value)}
                  className="w-full px-3.5 py-2 font-mono text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                />
              </div>

              {error && (
                <div role="alert" className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
                  {error}
                </div>
              )}

              <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSelectedProvider(null)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white"
                >
                  {submitting ? 'Cifrando credenciales…' : 'Guardar en bóveda'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
