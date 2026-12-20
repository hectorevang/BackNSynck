import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Camera,
  CheckCircle2,
  Download,
  FolderArchive,
  FolderOpen,
  Image as ImageIcon,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { api, formatBytes, formatDateTime } from '../lib/api.ts';
import type {
  BackSynckState,
  CameraBrand,
  FolderCompressionLevel,
  PhotoItemMetadata,
  PhotoLibraryRecord,
  ThumbnailPreviewResult,
} from '../types.ts';

interface PhotosViewProps {
  token: string;
  state: BackSynckState;
  onRefreshState: () => Promise<void>;
  onNotify: (title: string, body: string, severity?: 'info' | 'success' | 'error', native?: boolean) => void;
}

const PHOTO_ACCEPT =
  '.nef,.nrw,.arw,.srf,.sr2,.dng,.rw2,.raw,.cr2,.cr3,.raf,.orf,.pef,.jpg,.jpeg,.png,.webp,.tif,.tiff,.avif,.heic';

const PHOTO_EXT_RE = /\.(nef|nrw|arw|srf|sr2|dng|rw2|raw|cr2|cr3|raf|orf|pef|jpe?g|png|webp|tiff?|avif|heic)$/i;

const COMPRESSION_LABELS: Record<FolderCompressionLevel, string> = {
  gzip_max: 'Sólida máxima (Gzip 9)',
  gzip_balanced: 'Sólida balanceada (Gzip 6)',
  store: 'Solo carpeta (.tar sin compresión)',
};

const EXTRACTION_LABELS: Record<PhotoItemMetadata['extractionMethod'], string> = {
  embedded_raw_jpeg: 'Vista previa embebida RAW',
  direct_image: 'Decodificación directa',
  raw_header_fallback: 'Ficha de metadatos RAW',
};

/**
 * Loads an AES-256-GCM decrypted <=100 KB thumbnail via authenticated fetch into a memory ObjectURL.
 */
const SecureThumbnailImage: React.FC<{
  token: string;
  photo: PhotoItemMetadata;
  className?: string;
}> = ({ token, photo, className = 'w-full h-full object-cover' }) => {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setFailed(false);

    api
      .fetchThumbnailObjectUrl(token, photo.id)
      .then((resUrl) => {
        if (!active) {
          URL.revokeObjectURL(resUrl);
          return;
        }
        objectUrl = resUrl;
        setUrl(resUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [token, photo.id]);

  if (failed) {
    return (
      <div className="w-full h-full bg-slate-100 dark:bg-slate-800 flex flex-col items-center justify-center p-3 text-center">
        <Camera className="w-5 h-5 text-slate-400 mb-1" />
        <span className="text-[11px] font-mono text-slate-500 truncate max-w-full">
          {photo.fileName}
        </span>
      </div>
    );
  }

  if (!url) {
    return <div className="w-full h-full bg-slate-100 dark:bg-slate-800/80 animate-pulse" />;
  }

  return (
    <img
      src={url}
      alt={photo.fileName}
      referrerPolicy="no-referrer"
      className={className}
    />
  );
};

export const PhotosView: React.FC<PhotosViewProps> = ({
  token,
  state,
  onRefreshState,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'libraries' | 'generator'>('libraries');

  // ── Folder Backup Builder State ───────────────────────────────────────────
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [libraryName, setLibraryName] = useState('');
  const [folderName, setFolderName] = useState('');
  const [compressionLevel, setCompressionLevel] = useState<FolderCompressionLevel>('gzip_max');
  const [thumbnailMaxKb, setThumbnailMaxKb] = useState<number>(100);
  const [thumbnailWidth, setThumbnailWidth] = useState<number>(480);
  const [thumbnailFormat, setThumbnailFormat] = useState<'jpeg' | 'webp'>('jpeg');
  const [selectedDestIds, setSelectedDestIds] = useState<string[]>(['dest-local-primary']);

  const [processingFolder, setProcessingFolder] = useState(false);
  const [folderProgress, setFolderProgress] = useState<{
    current: number;
    total: number;
    stage: string;
    currentFile: string;
  } | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);

  // ── Library Gallery & Lightbox State ──────────────────────────────────────
  const [selectedLibraryId, setSelectedLibraryId] = useState<string | null>(
    state.photoLibraries[0]?.id ?? null,
  );
  const [brandFilter, setBrandFilter] = useState<'all' | CameraBrand>('all');
  const [photoSearch, setPhotoSearch] = useState('');
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    library: PhotoLibraryRecord;
    photo: PhotoItemMetadata;
  } | null>(null);
  const [verifyingLibId, setVerifyingLibId] = useState<string | null>(null);

  // ── Standalone Thumbnail Generator State ──────────────────────────────────
  const genInputRef = useRef<HTMLInputElement>(null);
  const [genMaxKb, setGenMaxKb] = useState<number>(100);
  const [genWidth, setGenWidth] = useState<number>(480);
  const [genFormat, setGenFormat] = useState<'jpeg' | 'webp'>('jpeg');
  const [generating, setGenerating] = useState(false);
  const [genResults, setGenResults] = useState<ThumbnailPreviewResult[]>([]);
  const [genError, setGenError] = useState<string | null>(null);

  useEffect(() => {
    if (
      state.photoLibraries.length > 0 &&
      (!selectedLibraryId || !state.photoLibraries.some((l) => l.id === selectedLibraryId))
    ) {
      setSelectedLibraryId(state.photoLibraries[0].id);
    }
  }, [state.photoLibraries, selectedLibraryId]);

  const activeLibrary = useMemo(
    () => state.photoLibraries.find((l) => l.id === selectedLibraryId) ?? state.photoLibraries[0] ?? null,
    [state.photoLibraries, selectedLibraryId],
  );

  const filteredPhotos = useMemo(() => {
    if (!activeLibrary) return [];
    return activeLibrary.photos.filter((p) => {
      if (brandFilter !== 'all' && p.cameraBrand !== brandFilter) return false;
      if (photoSearch.trim()) {
        const q = photoSearch.toLowerCase();
        return (
          p.fileName.toLowerCase().includes(q) ||
          p.relativePath.toLowerCase().includes(q) ||
          (p.cameraModel && p.cameraModel.toLowerCase().includes(q)) ||
          p.cameraBrand.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [activeLibrary, brandFilter, photoSearch]);

  const handlePickFolderFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setFolderError(null);
    const arr = Array.from(fileList).filter((f) => PHOTO_EXT_RE.test(f.name) || f.type.startsWith('image/'));
    if (arr.length === 0) {
      setFolderError(
        'No se detectaron imágenes compatibles (.NEF, .ARW, .DNG, .RW2, .CR2, .JPG, .PNG, .WEBP) en la selección.',
      );
      return;
    }

    setSelectedFiles(arr);

    // Derive clean folder name from webkitRelativePath if a full directory was picked
    const firstRel = (arr[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
    const detectedDir = firstRel.includes('/') ? firstRel.split('/')[0] : `Sesion-RAW-${new Date().toISOString().slice(0, 10)}`;
    setFolderName(detectedDir);
    if (!libraryName.trim()) {
      setLibraryName(detectedDir);
    }
  };

  const toggleDest = (id: string) => {
    setSelectedDestIds((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((item) => item !== id) : prev) : [...prev, id],
    );
  };

  const handleStartFolderBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setFolderError(null);
    if (selectedFiles.length === 0) {
      setFolderError('Seleccione una carpeta o lote de fotografías RAW/estándar.');
      return;
    }

    const finalTitle = libraryName.trim() || folderName.trim() || 'Biblioteca Fotográfica';
    const finalFolder = folderName.trim() || finalTitle;

    setProcessingFolder(true);
    setFolderProgress({
      current: 0,
      total: selectedFiles.length,
      stage: 'Inicializando sesión cifrada de carpeta…',
      currentFile: '',
    });

    try {
      const { library } = await api.createPhotoLibrary(token, {
        name: finalTitle,
        folderName: finalFolder,
        destinationIds: selectedDestIds,
        compressionLevel,
        thumbnailMaxKb,
        thumbnailTargetWidth: thumbnailWidth,
        thumbnailFormat,
      });

      for (let i = 0; i < selectedFiles.length; i++) {
        const file = selectedFiles[i];
        const rel =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
          `${finalFolder}/${file.name}`;
        setFolderProgress({
          current: i + 1,
          total: selectedFiles.length,
          stage: `Generando miniatura ≤ ${thumbnailMaxKb} KB y preparando archivo…`,
          currentFile: file.name,
        });
        await api.uploadPhotoToLibrary(token, library.id, file, rel);
      }

      setFolderProgress({
        current: selectedFiles.length,
        total: selectedFiles.length,
        stage: 'Comprimiendo carpeta sólida (.tar.gz) y cifrando con AES-256-GCM…',
        currentFile: finalFolder,
      });

      const finalized = await api.finalizePhotoLibrary(token, library.id);
      await onRefreshState();
      setSelectedLibraryId(finalized.library.id);
      setSelectedFiles([]);
      setLibraryName('');
      setFolderName('');
      if (folderInputRef.current) folderInputRef.current.value = '';
      if (filesInputRef.current) filesInputRef.current.value = '';

      onNotify(
        'Biblioteca fotográfica respaldada',
        `${finalized.library.photoCount} fotos comprimidas a nivel de carpeta (${finalized.library.spaceSavedPercent}% ahorro) con miniaturas de ${formatBytes(finalized.library.totalThumbnailsBytes)}.`,
        'success',
        true,
      );
    } catch (err) {
      setFolderError(err instanceof Error ? err.message : 'Error al respaldar la carpeta fotográfica.');
      await onRefreshState();
    } finally {
      setProcessingFolder(false);
      setFolderProgress(null);
    }
  };

  const handleVerifyLibrary = async (libraryId: string) => {
    setVerifyingLibId(libraryId);
    try {
      const res = await api.verifyPhotoLibrary(token, libraryId);
      await onRefreshState();
      onNotify(
        res.valid ? 'Integridad de carpeta verificada' : 'Alerta de integridad',
        res.message,
        res.valid ? 'success' : 'error',
      );
    } catch (err) {
      onNotify('Error al verificar', err instanceof Error ? err.message : 'Fallo de verificación.', 'error');
    } finally {
      setVerifyingLibId(null);
    }
  };

  const handleDownloadLibrary = async (lib: PhotoLibraryRecord) => {
    try {
      await api.downloadPhotoLibraryArchive(token, lib);
      onNotify('Carpeta restaurada', `Se descifró ${lib.folderName}.tar con sus archivos originales.`, 'success');
    } catch (err) {
      onNotify('Error al restaurar', err instanceof Error ? err.message : 'Fallo de descarga.', 'error');
    }
  };

  const handleDownloadOriginalPhoto = async (lib: PhotoLibraryRecord, photo: PhotoItemMetadata) => {
    try {
      await api.downloadSingleOriginalPhoto(token, lib.id, photo);
      onNotify('Fotografía original restaurada', `Se extrajo ${photo.fileName} desde el paquete cifrado.`, 'success');
    } catch (err) {
      onNotify('Error al extraer foto', err instanceof Error ? err.message : 'Fallo al extraer archivo.', 'error');
    }
  };

  const handleDeleteLibrary = async (lib: PhotoLibraryRecord) => {
    try {
      await api.deletePhotoLibrary(token, lib.id);
      await onRefreshState();
      onNotify('Biblioteca eliminada', `"${lib.name}" y sus miniaturas cifradas fueron eliminadas.`, 'info');
    } catch (err) {
      onNotify('Error al eliminar', err instanceof Error ? err.message : 'No se pudo eliminar.', 'error');
    }
  };

  // Standalone RAW / Photo Thumbnail Generator Handler
  const handleGenerateStandalone = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setGenError(null);
    const files = Array.from(fileList);
    setGenerating(true);

    try {
      const produced: ThumbnailPreviewResult[] = [];
      for (const file of files) {
        const res = await api.generateThumbnailPreview(token, file, {
          maxKb: genMaxKb,
          targetWidth: genWidth,
          format: genFormat,
        });
        produced.push(res);
      }
      setGenResults((prev) => [...produced, ...prev].slice(0, 24));
      onNotify(
        'Miniaturas generadas',
        `${produced.length} miniatura(s) listas por debajo de ${genMaxKb} KB.`,
        'success',
      );
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Error generando miniatura.');
    } finally {
      setGenerating(false);
      if (genInputRef.current) genInputRef.current.value = '';
    }
  };

  const downloadDataUrl = (item: ThumbnailPreviewResult) => {
    const ext = item.mimeType === 'image/webp' ? 'webp' : 'jpg';
    const base = item.fileName.replace(/\.[^.]+$/, '');
    const a = document.createElement('a');
    a.href = item.previewDataUrl;
    a.download = `${base}-thumb.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const totalSelectedBytes = useMemo(
    () => selectedFiles.reduce((acc, f) => acc + f.size, 0),
    [selectedFiles],
  );
  const selectedRawCount = useMemo(
    () =>
      selectedFiles.filter((f) =>
        /\.(nef|nrw|arw|srf|sr2|dng|rw2|raw|cr2|cr3|raf|orf|pef)$/i.test(f.name),
      ).length,
    [selectedFiles],
  );

  return (
    <div className="space-y-6">
      {/* Top 4-Column Photo Library KPI Strip */}
      <section
        aria-label="Resumen de bibliotecas fotográficas"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800"
      >
        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Carpetas fotográficas
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
            {state.summary.photoLibrariesCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Compresión sólida a nivel de folder
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Fotografías indexadas
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
            {state.summary.totalPhotosCount}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {state.summary.totalRawPhotosCount} archivos RAW · Cifrado AES-256-GCM
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Índice de miniaturas rápidas
          </p>
          <p className="mt-2 font-mono text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">
            {formatBytes(state.summary.totalThumbnailsBytes)}
          </p>
          <p className="mt-1.5 text-xs text-emerald-700 dark:text-emerald-400">
            Tope ≤ 100 KB por foto · Vista instantánea
          </p>
        </div>

        <div className="p-5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Formatos RAW nativos
          </p>
          <p className="mt-2 font-mono text-sm font-semibold text-slate-900 dark:text-white leading-snug">
            NEF · ARW · DNG · RW2
          </p>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            Nikon · Sony · DJI · Panasonic + JPG/PNG
          </p>
        </div>
      </section>

      {/* Mode Switcher: Folder Backup & Gallery vs. Standalone Thumbnail Generator */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center p-1 bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('libraries')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'libraries'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <FolderArchive className="w-3.5 h-3.5" />
            Respaldo por carpeta y galería
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('generator')}
            className={`inline-flex items-center gap-2 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'generator'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            Generador de miniaturas RAW (≤ 100 KB)
          </button>
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400">
          Soporta archivos RAW individuales de hasta 120 MB
        </p>
      </div>

      {activeTab === 'libraries' ? (
        <div className="space-y-6">
          {/* Folder-Level Photo Library Ingestion Card */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Respaldar carpeta de fotografías con compresión sólida y miniaturas
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-2xl">
                  Empaqueta y comprime la carpeta completa como un único archivo sólido cifrado con
                  AES-256-GCM mientras genera miniaturas ligeras (≤ 100 KB) para explorar archivos
                  RAW de 20 MB+ al instante.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                  onChange={(e) => handlePickFolderFiles(e.target.files)}
                  className="hidden"
                />
                <input
                  ref={filesInputRef}
                  type="file"
                  multiple
                  accept={PHOTO_ACCEPT}
                  onChange={(e) => handlePickFolderFiles(e.target.files)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={processingFolder}
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white transition-colors whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Seleccionar carpeta
                </button>
                <button
                  type="button"
                  disabled={processingFolder}
                  onClick={() => filesInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Elegir archivos RAW/fotos
                </button>
              </div>
            </div>

            <form onSubmit={handleStartFolderBackup} className="pt-5 space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="space-y-1.5">
                  <label htmlFor="plib-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Nombre de la biblioteca / sesión
                  </label>
                  <input
                    id="plib-name"
                    type="text"
                    required
                    value={libraryName}
                    onChange={(e) => setLibraryName(e.target.value)}
                    placeholder="Ej. Patagonia Nikon Z8 + DJI"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="plib-comp" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Compresión a nivel de carpeta
                  </label>
                  <select
                    id="plib-comp"
                    value={compressionLevel}
                    onChange={(e) => setCompressionLevel(e.target.value as FolderCompressionLevel)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value="gzip_max">Sólida máxima (Gzip nivel 9)</option>
                    <option value="gzip_balanced">Sólida balanceada (Gzip nivel 6)</option>
                    <option value="store">Solo empaquetado .tar (sin compresión)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="plib-kb" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Peso máximo de miniatura
                  </label>
                  <select
                    id="plib-kb"
                    value={thumbnailMaxKb}
                    onChange={(e) => setThumbnailMaxKb(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                  >
                    <option value={100}>≤ 100 KB (Alta nitidez)</option>
                    <option value={75}>≤ 75 KB (Equilibrado)</option>
                    <option value={50}>≤ 50 KB (Ultra ligero)</option>
                    <option value={35}>≤ 35 KB (Mínimo espacio)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="plib-fmt" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Formato y ancho de miniatura
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      id="plib-fmt"
                      value={thumbnailFormat}
                      onChange={(e) => setThumbnailFormat(e.target.value as 'jpeg' | 'webp')}
                      className="px-2.5 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    >
                      <option value="jpeg">JPEG</option>
                      <option value="webp">WebP</option>
                    </select>
                    <select
                      aria-label="Ancho de miniatura"
                      value={thumbnailWidth}
                      onChange={(e) => setThumbnailWidth(Number(e.target.value))}
                      className="px-2.5 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                    >
                      <option value={320}>320 px</option>
                      <option value={480}>480 px</option>
                      <option value={640}>640 px</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Destinations Selector */}
              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">Destinos:</span>
                  {state.destinations.map((dest) => (
                    <label
                      key={dest.id}
                      className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={selectedDestIds.includes(dest.id)}
                        onChange={() => toggleDest(dest.id)}
                        className="rounded border-slate-300 text-blue-700"
                      />
                      <span>{dest.name}</span>
                    </label>
                  ))}
                </div>

                <div className="flex items-center gap-3">
                  {selectedFiles.length > 0 && (
                    <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {selectedFiles.length} archivo(s) ({selectedRawCount} RAW) · {formatBytes(totalSelectedBytes)}
                    </span>
                  )}
                  <button
                    type="submit"
                    disabled={processingFolder || selectedFiles.length === 0}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-blue-700 hover:bg-slate-800 dark:hover:bg-blue-800 disabled:opacity-50 text-white transition-colors whitespace-nowrap"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    {processingFolder ? 'Procesando carpeta…' : 'Comprimir carpeta y cifrar'}
                  </button>
                </div>
              </div>

              {folderProgress && (
                <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                      {folderProgress.stage} {folderProgress.currentFile && `· ${folderProgress.currentFile}`}
                    </span>
                    <span className="font-mono tabular-nums text-blue-700 dark:text-blue-400 shrink-0">
                      {folderProgress.current} / {folderProgress.total}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 transition-all duration-200"
                      style={{
                        width: `${Math.round((folderProgress.current / Math.max(folderProgress.total, 1)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {folderError && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
                >
                  {folderError}
                </div>
              )}
            </form>
          </section>

          {/* Sealed Photo Libraries List + Quick Thumbnail Contact Sheet */}
          {state.photoLibraries.length === 0 ? (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-6 py-12 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Todavía no hay bibliotecas fotográficas respaldadas
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-lg mx-auto">
                Seleccione una carpeta con fotos RAW (Nikon .NEF, Sony .ARW, DJI .DNG, Panasonic
                .RW2) o imágenes estándar arriba para comprimirlas a nivel de carpeta y navegar su
                galería de miniaturas cifradas.
              </p>
            </section>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* Left Column: Libraries Index */}
              <section className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                    Carpetas selladas ({state.photoLibraries.length})
                  </h2>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {state.photoLibraries.map((lib) => {
                    const selected = activeLibrary?.id === lib.id;
                    return (
                      <div
                        key={lib.id}
                        className={`p-4 transition-colors ${
                          selected
                            ? 'bg-blue-50/60 dark:bg-blue-950/30'
                            : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedLibraryId(lib.id)}
                          className="w-full text-left space-y-1.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {lib.name}
                            </span>
                            {lib.verificationStatus === 'verified' ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            {lib.photoCount} fotos ({lib.rawCount} RAW) · {formatBytes(lib.totalOriginalBytes)} →{' '}
                            {formatBytes(lib.compressedArchiveBytes)}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                            {COMPRESSION_LABELS[lib.compressionLevel]} · Ahorro {lib.spaceSavedPercent}% · Miniaturas{' '}
                            {formatBytes(lib.totalThumbnailsBytes)}
                          </p>
                        </button>

                        <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                            {formatDateTime(lib.sealedAt || lib.createdAt)}
                          </span>
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={verifyingLibId === lib.id || lib.status !== 'sealed'}
                              onClick={() => handleVerifyLibrary(lib.id)}
                              title="Verificar integridad AES-256-GCM"
                              className="p-1.5 rounded text-slate-500 hover:text-blue-700 dark:hover:text-blue-400 hover:bg-white dark:hover:bg-slate-800"
                            >
                              <ShieldCheck className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={lib.status !== 'sealed'}
                              onClick={() => handleDownloadLibrary(lib)}
                              title="Descifrar y descargar carpeta completa (.tar)"
                              className="p-1.5 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-white dark:hover:bg-slate-800"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteLibrary(lib)}
                              title="Eliminar biblioteca"
                              className="p-1.5 rounded text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Right Column: Quick Thumbnail Contact Sheet Gallery */}
              {activeLibrary && (
                <section className="xl:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="p-5 border-b border-slate-200 dark:border-slate-800 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                          Vista rápida: {activeLibrary.name}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                          {activeLibrary.packageFile || 'En proceso'} · {activeLibrary.photoCount} fotos · Carpeta{' '}
                          {formatBytes(activeLibrary.compressedArchiveBytes)} · Miniaturas{' '}
                          {formatBytes(activeLibrary.totalThumbnailsBytes)}
                        </p>
                      </div>
                      {activeLibrary.status === 'sealed' && (
                        <button
                          type="button"
                          onClick={() => handleDownloadLibrary(activeLibrary)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Restaurar carpeta (.tar)
                        </button>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="relative flex-1 max-w-xs">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={photoSearch}
                          onChange={(e) => setPhotoSearch(e.target.value)}
                          placeholder="Buscar archivo o cámara…"
                          className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                        />
                      </div>

                      <div className="inline-flex flex-wrap items-center p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
                        {(['all', 'Nikon', 'Sony', 'DJI', 'Panasonic', 'Estándar'] as const).map((brand) => (
                          <button
                            key={brand}
                            type="button"
                            onClick={() => setBrandFilter(brand)}
                            className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                              brandFilter === brand
                                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {brand === 'all' ? 'Todas' : brand}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {filteredPhotos.length === 0 ? (
                    <div className="p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                      No hay fotografías que coincidan con el filtro seleccionado.
                    </div>
                  ) : (
                    <div className="p-5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                      {filteredPhotos.map((photo) => (
                        <div
                          key={photo.id}
                          className="group border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-slate-50/40 dark:bg-slate-950/40 flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => setLightboxPhoto({ library: activeLibrary, photo })}
                            className="aspect-[3/2] w-full overflow-hidden bg-slate-100 dark:bg-slate-900 relative text-left"
                          >
                            <SecureThumbnailImage token={token} photo={photo} />
                          </button>
                          <div className="p-2.5 space-y-1 flex-1 flex flex-col justify-between">
                            <div>
                              <p className="text-xs font-medium text-slate-900 dark:text-white truncate" title={photo.fileName}>
                                {photo.fileName}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {photo.cameraModel || photo.cameraBrand} · {photo.extension.replace('.', '').toUpperCase()}
                              </p>
                            </div>
                            <div className="pt-1.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              <span title="Original → Miniatura">
                                {formatBytes(photo.originalSizeBytes)} →{' '}
                                <strong className="text-emerald-700 dark:text-emerald-400 font-medium">
                                  {formatBytes(photo.thumbnailSizeBytes)}
                                </strong>
                              </span>
                              {activeLibrary.status === 'sealed' && (
                                <button
                                  type="button"
                                  onClick={() => handleDownloadOriginalPhoto(activeLibrary, photo)}
                                  title="Descargar archivo RAW/original completo"
                                  className="p-1 rounded text-slate-400 hover:text-blue-700 dark:hover:text-blue-400"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      ) : (
        /* Tab 2: Standalone RAW & High-Res Thumbnail Generator (<= 100 KB) */
        <div className="space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Generador instantáneo de miniaturas RAW (≤ 100 KB)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 max-w-2xl">
                  Extrae automáticamente la vista previa de archivos RAW pesados (Nikon .NEF, Sony
                  .ARW, DJI .DNG, Panasonic .RW2 de 20 MB+) o fotografías de alta resolución y las
                  optimiza por debajo del límite configurado.
                </p>
              </div>

              <div>
                <input
                  ref={genInputRef}
                  type="file"
                  multiple
                  accept={PHOTO_ACCEPT}
                  onChange={(e) => handleGenerateStandalone(e.target.files)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={generating}
                  onClick={() => genInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 disabled:opacity-60 text-white transition-colors whitespace-nowrap"
                >
                  <ImageIcon className="w-4 h-4" />
                  {generating ? 'Extrayendo y optimizando…' : 'Cargar RAW / fotos para generar miniaturas'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="gen-kb" className="font-medium text-slate-700 dark:text-slate-300">
                    Tope de tamaño
                  </label>
                  <span className="font-mono font-semibold text-blue-700 dark:text-blue-400 tabular-nums">
                    ≤ {genMaxKb} KB
                  </span>
                </div>
                <input
                  id="gen-kb"
                  type="range"
                  min={25}
                  max={100}
                  step={5}
                  value={genMaxKb}
                  onChange={(e) => setGenMaxKb(Number(e.target.value))}
                  className="w-full accent-blue-700"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="gen-width" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Dimensión máxima (lado mayor)
                </label>
                <select
                  id="gen-width"
                  value={genWidth}
                  onChange={(e) => setGenWidth(Number(e.target.value))}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value={320}>320 px (Compacta)</option>
                  <option value={480}>480 px (Estándar galería)</option>
                  <option value={640}>640 px (Alta nitidez)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="gen-format" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Formato de salida
                </label>
                <select
                  id="gen-format"
                  value={genFormat}
                  onChange={(e) => setGenFormat(e.target.value as 'jpeg' | 'webp')}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white"
                >
                  <option value="jpeg">JPEG progresivo (MozJPEG)</option>
                  <option value="webp">WebP (Mayor compresión)</option>
                </select>
              </div>
            </div>

            {genError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
              >
                {genError}
              </div>
            )}
          </section>

          {genResults.length > 0 && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  Miniaturas generadas ({genResults.length})
                </h3>
                <button
                  type="button"
                  onClick={() => setGenResults([])}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  Limpiar resultados
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
                {genResults.map((item, idx) => (
                  <div
                    key={`${item.fileName}-${idx}`}
                    className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden bg-slate-50/40 dark:bg-slate-950/40 flex flex-col"
                  >
                    <div className="aspect-[3/2] bg-slate-900 overflow-hidden">
                      <img
                        src={item.previewDataUrl}
                        alt={item.fileName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <div className="p-4 space-y-2.5 flex-1 flex flex-col justify-between">
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {item.fileName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {item.cameraModel || item.cameraBrand} · {EXTRACTION_LABELS[item.extractionMethod]}
                        </p>
                      </div>

                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1 text-xs font-mono tabular-nums">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500 font-sans">Original → Miniatura</span>
                          <span className="text-slate-900 dark:text-white">
                            {formatBytes(item.originalSizeBytes)} →{' '}
                            <strong className="text-emerald-700 dark:text-emerald-400">
                              {formatBytes(item.thumbnailSizeBytes)}
                            </strong>
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span>
                            {item.width}×{item.height} px · {item.elapsedMs} ms
                          </span>
                          <span className="text-emerald-700 dark:text-emerald-400">
                            -{item.reductionPercent}% peso
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => downloadDataUrl(item)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Descargar miniatura ({formatBytes(item.thumbnailSizeBytes)})
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Lightbox Detail Modal for Quick Thumbnail Inspection + Original RAW Extraction */}
      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="lightbox-photo-title"
          onClick={() => setLightboxPhoto(null)}
        >
          <div
            className="w-full max-w-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h3 id="lightbox-photo-title" className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {lightboxPhoto.photo.fileName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                  {lightboxPhoto.photo.relativePath}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLightboxPhoto(null)}
                aria-label="Cerrar vista previa"
                className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-950 max-h-[55vh] flex items-center justify-center overflow-hidden">
              <SecureThumbnailImage
                token={token}
                photo={lightboxPhoto.photo}
                className="max-h-[55vh] w-auto object-contain"
              />
            </div>

            <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1 text-xs">
                <p className="text-slate-800 dark:text-slate-200 font-medium">
                  {lightboxPhoto.photo.cameraModel || lightboxPhoto.photo.cameraBrand} ·{' '}
                  {EXTRACTION_LABELS[lightboxPhoto.photo.extractionMethod]}
                </p>
                <p className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Original: {formatBytes(lightboxPhoto.photo.originalSizeBytes)} · Miniatura cifrada:{' '}
                  {formatBytes(lightboxPhoto.photo.thumbnailSizeBytes)} ({lightboxPhoto.photo.thumbnailWidth}×
                  {lightboxPhoto.photo.thumbnailHeight} px)
                </p>
                <p className="font-mono text-[11px] text-slate-400 break-all">
                  SHA-256: {lightboxPhoto.photo.sha256Original.slice(0, 32)}…
                </p>
              </div>

              {lightboxPhoto.library.status === 'sealed' && (
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadOriginalPhoto(lightboxPhoto.library, lightboxPhoto.photo)
                  }
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-blue-700 hover:bg-blue-800 text-white whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Extraer original ({formatBytes(lightboxPhoto.photo.originalSizeBytes)})
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
