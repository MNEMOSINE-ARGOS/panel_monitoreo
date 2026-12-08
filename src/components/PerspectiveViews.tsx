import React, { useState, useEffect, useMemo, useRef } from 'react';
import { MediaRecord, Calificacion, FilterState, FilterOptionItem, PerspectiveDeepDive } from '../types';
import { repository } from '../services/repository';
import { PoliticalAnalysisCharts } from './PoliticalAnalysisCharts';
import { generatePerspectivePdf } from '../utils/generatePerspectivePdf';
import { getPresetDateRange } from '../utils/dateUtils';
import {
  Users,
  Newspaper,
  Tag,
  Search,
  Smile,
  Meh,
  Frown,
  ExternalLink,
  ChevronRight,
  TrendingUp,
  BarChart3,
  Calendar,
  Sparkles,
  ShieldCheck,
  Building2,
  RefreshCw,
  MapPin,
  Compass,
  Layers,
  FileText,
  Activity,
  Download,
  CheckCircle2,
  CalendarDays,
  MapIcon,
  Gauge
} from 'lucide-react';
import { GeoCategoryFilterButtons } from './GeoCategoryFilterButtons';
import { BTN_PRIMARIO, BTN_EXITO, SEG_CONTENEDOR, segItem, chipItem } from './ui/botones';
import { FacebookToggle } from './FacebookToggle';

export type PerspectiveMode = 'actores' | 'medios' | 'temas';

interface PerspectiveEntity {
  name: string;
  total: number;
  pos: number;
  neu: number;
  neg: number;
  netSentiment: number;
}

interface PerspectiveViewsProps {
  initialMode?: PerspectiveMode;
  /** Avisa el cambio de Actores / Medios / Temas para que el menú lateral marque la misma vista. */
  onModeChange?: (mode: PerspectiveMode) => void;
  initialDateRange?: { preset: string; start: string; end: string };
  onSelectEntityFilter: (
    type: 'actor' | 'medio' | 'tema',
    name: string,
    dateRange?: { preset: string; start: string; end: string }
  ) => void;
  onOpenRecord: (record: MediaRecord) => void;
  filters?: FilterState;
  onFilterChange?: (updater: (prev: FilterState) => FilterState) => void;
  availableEstados?: Array<string | FilterOptionItem>;
  availableMunicipios?: Array<string | FilterOptionItem>;
  availableCategorias?: Array<string | FilterOptionItem>;
  incluirFacebook?: boolean;
  onToggleFacebook?: () => void;
}

/** Textos de cada proceso de lectura. */
// `tinta` es el mismo color de ícono que usa cada vista en el menú lateral (Sidebar.tsx)
// Etiqueta de cada fila de filtros: ícono sin fondo + título. El ícono se tiñe cuando la fila tiene
// un filtro aplicado y hace un pequeño asentamiento cuando ese valor cambia.
const FilaTitulo: React.FC<{
  icono: React.ElementType;
  titulo: string;
  activo?: boolean;
  animKey?: string;
}> = ({ icono: Icono, titulo, activo = false, animKey }) => (
  <div className="min-w-0 flex items-center gap-2.5">
    <Icono
      key={animKey}
      aria-hidden="true"
      strokeWidth={2}
      className={`fila-icono h-[18px] w-[18px] shrink-0 transition-colors duration-200 ${
        activo ? 'text-cyan-600 dark:text-cyan-400' : 'text-slate-400 group-hover/fila:text-slate-600 dark:text-slate-500 dark:group-hover/fila:text-slate-300'
      }`}
    />
    <p className="text-[15px] font-semibold tracking-[-0.01em] text-slate-900 dark:text-white">{titulo}</p>
  </div>
);

const MODOS: Record<PerspectiveMode, { titulo: string; corto: string; descripcion: string; acota: string; icono: React.ElementType; tinta: string }> = {
  actores: {
    titulo: 'Actores',
    corto: 'Actores',
    descripcion: 'Seguimiento reputacional individual: balance de opinión, medios que lo cubren y sus notas más recientes.',
    acota: 'los actores',
    icono: Users,
    tinta: 'text-teal-ink dark:text-teal-glow'
  },
  medios: {
    titulo: 'Medios de comunicación',
    corto: 'Medios',
    descripcion: 'Línea editorial, reporteros más activos, volumen de notas y tono informativo de cada medio.',
    acota: 'los medios',
    icono: Newspaper,
    tinta: 'text-blue-ink dark:text-blue-glow'
  },
  temas: {
    titulo: 'Temas y agenda pública',
    corto: 'Temas',
    descripcion: 'Coyuntura y agenda pública: actores involucrados y medios con mayor cobertura.',
    acota: 'los temas',
    icono: Tag,
    tinta: 'text-gold-ink dark:text-gold-glow'
  }
};

const ETIQUETAS_PERIODO: Record<'all' | 'today' | '7d' | '30d' | '60d' | '90d', string> = {
  all: 'Todo',
  today: 'Hoy',
  '7d': '7 días',
  '30d': '30 días',
  '60d': '60 días',
  '90d': '90 días'
};

const TONOS: Array<{ valor: Calificacion; etiqueta: string; Icono: React.ElementType; activo: string; inactivo: string }> = [
  {
    valor: 'Positiva',
    etiqueta: 'Positivas',
    Icono: Smile,
    activo: 'bg-white dark:bg-slate-700 text-teal-ink dark:text-teal-glow',
    inactivo: 'text-slate-600 dark:text-slate-300 hover:text-teal-ink dark:hover:text-teal-glow'
  },
  {
    valor: 'Neutral',
    etiqueta: 'Neutrales',
    Icono: Meh,
    activo: 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white',
    inactivo: 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
  },
  {
    valor: 'Negativa',
    etiqueta: 'Negativas',
    Icono: Frown,
    activo: 'bg-white dark:bg-slate-700 text-argos-pink',
    inactivo: 'text-slate-600 dark:text-slate-300 hover:text-argos-pink'
  }
];

export const PerspectiveViews: React.FC<PerspectiveViewsProps> = ({
  initialMode = 'actores',
  onModeChange,
  initialDateRange,
  onSelectEntityFilter,
  onOpenRecord,
  filters,
  onFilterChange,
  availableEstados = [],
  availableMunicipios = [],
  availableCategorias = [],
  incluirFacebook,
  onToggleFacebook
}) => {
  const [activeMode, setActiveMode] = useState<PerspectiveMode>(initialMode);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedEntityName, setSelectedEntityName] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingDeepDive, setLoadingDeepDive] = useState(false);

  // Date range state for 3-perspectives reading
  const [dateRange, setDateRange] = useState<{
    preset: 'all' | 'today' | '7d' | '30d' | '60d' | '90d' | 'custom';
    start: string;
    end: string;
  }>({
    preset: (initialDateRange?.preset as any) || 'all',
    start: initialDateRange?.start || '',
    end: initialDateRange?.end || ''
  });

  // Perspective summary data
  const [data, setData] = useState<{
    actores: PerspectiveEntity[];
    medios: PerspectiveEntity[];
    temas: PerspectiveEntity[];
  }>({
    actores: [],
    medios: [],
    temas: []
  });

  // Deep dive data for selected entity
  const [deepDive, setDeepDive] = useState<PerspectiveDeepDive | null>(null);
  const [activeDetailTab, setActiveDetailTab] = useState<'charts' | 'notes'>('charts');
  const [generatingPdf, setGeneratingPdf] = useState(false);
  const [pdfSuccess, setPdfSuccess] = useState(false);

  const handleExportPoliticalPdf = async () => {
    if (!deepDive) return;

    setGeneratingPdf(true);
    setPdfSuccess(false);
    try {
      await generatePerspectivePdf({
        deepDive,
        entityName: deepDive.name,
        mode: activeMode,
        dateRange: dateRange.preset !== 'all' ? dateRange : undefined,
        filters
      });
      setPdfSuccess(true);
      setTimeout(() => setPdfSuccess(false), 4000);
    } catch (err) {
      console.error('Error al generar PDF de análisis político:', err);
    } finally {
      setGeneratingPdf(false);
    }
  };

  const toggleCalificacion = (calif: Calificacion) => {
    onFilterChange?.((prev) => ({
      ...prev,
      calificaciones: prev.calificaciones.includes(calif)
        ? prev.calificaciones.filter((c) => c !== calif)
        : [...prev.calificaciones, calif]
    }));
  };

  // Preset handler for date periods
  const handleDatePreset = (preset: 'all' | 'today' | '7d' | '30d' | '60d' | '90d' | 'custom') => {
    if (preset === 'custom') {
      setDateRange((prev) => ({ ...prev, preset: 'custom' }));
      return;
    }
    const { start, end } = getPresetDateRange(preset);

    setDateRange({
      preset,
      start,
      end
    });
  };

  // Load summaries on mount or whenever dateRange or extra filters change
  useEffect(() => {
    let isMounted = true;
    const loadSummaries = async () => {
      setLoading(true);
      try {
        const startParam = dateRange.preset === 'all' ? undefined : (dateRange.start || undefined);
        const endParam = dateRange.preset === 'all' ? undefined : (dateRange.end || undefined);
        const res = await repository.fetchPerspectives(
          false,
          startParam,
          endParam,
          filters?.estados,
          filters?.municipios,
          filters?.categorias,
          filters?.calificaciones
        );
        if (res && isMounted) {
          setData({
            actores: res.actores || [],
            medios: res.medios || [],
            temas: res.temas || []
          });
          // Auto-select first entity of current mode if none selected or if previous entity not in new list
          const currentList = res[activeMode] || [];
          if (currentList.length > 0) {
            setSelectedEntityName((prev) => {
              if (prev && currentList.some((e: PerspectiveEntity) => e.name === prev)) {
                return prev;
              }
              return currentList[0].name;
            });
          } else {
            setSelectedEntityName(null);
            setDeepDive(null);
          }
        }
      } catch (err) {
        console.error('Error fetching perspectives:', err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };
    loadSummaries();
    return () => {
      isMounted = false;
    };
  }, [
    dateRange.preset,
    dateRange.start,
    dateRange.end,
    filters?.estados,
    filters?.municipios,
    filters?.categorias,
    filters?.calificaciones
  ]);

  // Synchronize initialMode prop with activeMode state
  useEffect(() => {
    if (initialMode && initialMode !== activeMode) {
      setActiveMode(initialMode);
    }
  }, [initialMode]);

  // When activeMode changes, select the top entity in that mode if available
  useEffect(() => {
    const list = data[activeMode] || [];
    if (list.length > 0) {
      setSelectedEntityName(list[0].name);
    } else {
      setSelectedEntityName(null);
      setDeepDive(null);
    }
    setSearchTerm('');
  }, [activeMode, data]);

  // Fetch deep dive when selectedEntityName, activeMode, dateRange, or extra filters change
  useEffect(() => {
    if (!selectedEntityName) return;

    let isMounted = true;
    const fetchDetail = async () => {
      setLoadingDeepDive(true);
      try {
        const typeMap: Record<PerspectiveMode, 'actor' | 'medio' | 'tema'> = {
          actores: 'actor',
          medios: 'medio',
          temas: 'tema'
        };
        const startParam = dateRange.preset === 'all' ? undefined : (dateRange.start || undefined);
        const endParam = dateRange.preset === 'all' ? undefined : (dateRange.end || undefined);
        const detail = await repository.fetchEntityDeepDive(
          typeMap[activeMode],
          selectedEntityName,
          startParam,
          endParam,
          filters?.estados,
          filters?.municipios,
          filters?.categorias,
          filters?.calificaciones
        );
        if (detail && isMounted) {
          setDeepDive(detail);
        }
      } catch (err) {
        console.error('Error fetching deep dive:', err);
      } finally {
        if (isMounted) setLoadingDeepDive(false);
      }
    };

    fetchDetail();
    return () => {
      isMounted = false;
    };
  }, [
    selectedEntityName,
    activeMode,
    dateRange.preset,
    dateRange.start,
    dateRange.end,
    filters?.estados,
    filters?.municipios,
    filters?.categorias,
    filters?.calificaciones
  ]);

  // Current entity list filtered by search
  const currentEntities = useMemo(() => {
    const list = data[activeMode] || [];
    if (!searchTerm.trim()) return list;
    const term = searchTerm.toLowerCase();
    return list.filter((e) => e.name.toLowerCase().includes(term));
  }, [data, activeMode, searchTerm]);

  const getSentimentBadge = (calif?: string) => {
    const c = (calif || '').toLowerCase();
    if (c.includes('positiv')) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
          <Smile className="w-3 h-3" /> Positiva
        </span>
      );
    }
    if (c.includes('negativ')) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/30">
          <Frown className="w-3 h-3" /> Negativa
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-500/10 text-slate-600 dark:text-slate-300 border border-slate-500/30">
        <Meh className="w-3 h-3" /> Neutral
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Encabezado: proceso de lectura activo y selector Actores / Medios / Temas */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 px-6 py-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/70">
        {/* Un solo nodo con key: al cambiar de perspectiva se reemplaza entero y vuelve a animar */}
        {(() => {
          const Icono = MODOS[activeMode].icono;
          return (
            <div key={activeMode} className="titulo-texto min-w-0">
              <h2 className="flex items-center gap-3 text-[28px] leading-[1.1] font-bold tracking-[-0.025em] text-slate-950 dark:text-white">
                <Icono
                  className={`titulo-icono h-7 w-7 shrink-0 ${MODOS[activeMode].tinta}`}
                  strokeWidth={2}
                  aria-hidden="true"
                />
                <span>{MODOS[activeMode].titulo}</span>
              </h2>
              <p className="mt-1.5 text-[14px] leading-relaxed text-slate-600 dark:text-slate-300 max-w-2xl">
                {MODOS[activeMode].descripcion}
              </p>
            </div>
          );
        })()}

        <div role="tablist" aria-label="Proceso de lectura" className={`${SEG_CONTENEDOR} shrink-0 self-start md:self-auto`}>
          {(Object.keys(MODOS) as PerspectiveMode[]).map((m) => {
            const Icono = MODOS[m].icono;
            return (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={activeMode === m}
                onClick={() => {
                  setActiveMode(m);
                  onModeChange?.(m);
                }}
                className={segItem(activeMode === m)}
              >
                <Icono className={`w-4 h-4 ${MODOS[m].tinta}`} aria-hidden="true" />
                <span>{MODOS[m].corto}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Filtros: Periodo, Cobertura y Tono, una fila por nivel */}
      <div className="relative z-30 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800/70 divide-y divide-slate-100 dark:divide-slate-800">
        {/* Periodo */}
        <div className="group/fila flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-6 py-4">
          <FilaTitulo
            icono={CalendarDays}
            titulo="Periodo"
            activo={dateRange.preset !== 'all'}
            animKey={`${dateRange.preset}|${dateRange.start}|${dateRange.end}`}
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'today', '7d', '30d', '60d', '90d'] as const).map((p) => {
              const isActive = dateRange.preset === p;
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => handleDatePreset(p)}
                  className={chipItem(isActive)}
                >
                  {ETIQUETAS_PERIODO[p]}
                </button>
              );
            })}

            <div className="flex flex-wrap items-center gap-1.5 lg:pl-2 lg:ml-1 lg:border-l border-slate-200 dark:border-slate-700">
              <label className="sr-only" htmlFor="pv-fecha-desde">Desde</label>
              <input
                id="pv-fecha-desde"
                type="date"
                value={dateRange.start}
                onChange={(e) => setDateRange((prev) => ({ ...prev, preset: 'custom', start: e.target.value }))}
                className="h-8 px-3 text-[13px] rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/60"
              />
              <span className="text-[13px] text-slate-400" aria-hidden="true">–</span>
              <label className="sr-only" htmlFor="pv-fecha-hasta">Hasta</label>
              <input
                id="pv-fecha-hasta"
                type="date"
                value={dateRange.end}
                onChange={(e) => setDateRange((prev) => ({ ...prev, preset: 'custom', end: e.target.value }))}
                className="h-8 px-3 text-[13px] rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/60"
              />
              {dateRange.preset !== 'all' && (
                <button
                  type="button"
                  onClick={() => handleDatePreset('all')}
                  className="h-8 px-3 text-[13px] font-medium rounded-full text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  title="Volver a todo el histórico"
                >
                  Limpiar
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Cobertura: Estados, Municipios, Categorías */}
        {filters && onFilterChange && (
          <div className="group/fila flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-6 py-4">
            <FilaTitulo
              icono={MapIcon}
              titulo="Cobertura"
              activo={(filters.estados?.length || 0) + (filters.municipios?.length || 0) + (filters.categorias?.length || 0) > 0}
              animKey={[...(filters.estados || []), '|', ...(filters.municipios || []), '|', ...(filters.categorias || [])].join(',')}
            />

            <GeoCategoryFilterButtons
              filters={filters}
              onFilterChange={onFilterChange}
              availableEstados={availableEstados}
              availableMunicipios={availableMunicipios}
              availableCategorias={availableCategorias}
              layout="horizontal"
            />
          </div>
        )}

        {/* Tono */}
        {filters && onFilterChange && (
          <div className="group/fila flex flex-col lg:flex-row lg:items-center justify-between gap-3 px-6 py-4">
            <FilaTitulo
              icono={Gauge}
              titulo="Tono"
              activo={filters.calificaciones.length > 0}
              animKey={filters.calificaciones.join(',')}
            />

            <div className={`${SEG_CONTENEDOR} self-start lg:self-auto`}>
              {TONOS.map(({ valor, etiqueta, Icono, activo, inactivo }) => {
                const on = filters.calificaciones.includes(valor);
                return (
                  <button
                    key={valor}
                    type="button"
                    onClick={() => toggleCalificacion(valor)}
                    aria-pressed={on}
                    className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[13px] cursor-pointer select-none transition-[background-color,color] duration-150 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500/60 motion-reduce:transition-none ${
                      on ? `${activo} font-semibold shadow-sm shadow-slate-900/10` : `${inactivo} font-medium`
                    }`}
                  >
                    <Icono className="w-4 h-4" aria-hidden="true" />
                    <span>{etiqueta}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Main 2-Column Layout: Sidebar of Entities + Selected Entity Deep Dive */}
      <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Entity Directory (4 columns on lg) */}
        <div className="lg:col-span-4 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800/80 p-4 backdrop-blur-xl shadow-xs space-y-3">
          <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {activeMode === 'actores' && 'Directorio de Actores'}
              {activeMode === 'medios' && 'Directorio de Medios'}
              {activeMode === 'temas' && 'Directorio de Temas'}
            </span>
            <span className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400 font-semibold">
              {currentEntities.length} registros
            </span>
          </div>

          {/* Search in Directory */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={`Filtrar ${activeMode}...`}
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-cyan-500"
            />
          </div>

          {/* Entity List */}
          <div className="overflow-y-auto max-h-[580px] space-y-1.5 pr-1 scrollbar-thin">
            {loading ? (
              <div className="py-12 text-center text-xs text-slate-400 flex flex-col items-center gap-2">
                <RefreshCw className="w-5 h-5 animate-spin text-cyan-500" />
                <span>Consultando notas…</span>
              </div>
            ) : currentEntities.length > 0 ? (
              currentEntities.map((ent) => {
                const isSelected = selectedEntityName === ent.name;
                const posPct = ent.total > 0 ? Math.round((ent.pos / ent.total) * 100) : 0;
                const negPct = ent.total > 0 ? Math.round((ent.neg / ent.total) * 100) : 0;
                const neuPct = 100 - posPct - negPct;

                return (
                  <button
                    key={ent.name}
                    onClick={() => setSelectedEntityName(ent.name)}
                    className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer flex flex-col gap-1.5 ${
                      isSelected
                        ? 'border-cyan-500 bg-cyan-50/70 dark:bg-cyan-950/40 shadow-xs'
                        : 'border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`text-xs font-bold truncate ${isSelected ? 'text-cyan-700 dark:text-cyan-300' : 'text-slate-800 dark:text-slate-200'}`}>
                        {ent.name}
                      </span>
                      <span className="text-[11px] font-mono font-semibold text-slate-500 dark:text-slate-400 shrink-0">
                        {ent.total.toLocaleString()} notas
                      </span>
                    </div>

                    {/* Sentiment Balance bar */}
                    <div className="w-full h-1.5 rounded-full overflow-hidden flex bg-slate-100 dark:bg-slate-800">
                      <div style={{ width: `${posPct}%` }} className="bg-emerald-500" title={`Positivas: ${posPct}%`} />
                      <div style={{ width: `${neuPct}%` }} className="bg-slate-400/60" title={`Neutrales: ${neuPct}%`} />
                      <div style={{ width: `${negPct}%` }} className="bg-rose-500" title={`Negativas: ${negPct}%`} />
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-slate-400">
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">+{ent.pos} pos</span>
                      <span className="font-mono text-slate-500">{ent.neu} neu</span>
                      <span className="text-rose-600 dark:text-rose-400 font-medium">-{ent.neg} neg</span>
                    </div>
                  </button>
                );
              })
            ) : (
              <div className="py-8 text-center text-xs text-slate-400">
                No se encontraron coincidencias para &ldquo;{searchTerm}&rdquo;
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Entity Deep Dive Profile & Feed (8 columns on lg) */}
        <div className="lg:col-span-8 space-y-5">
          {loadingDeepDive ? (
            <div className="p-12 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800/80 text-center flex flex-col items-center justify-center gap-3">
              <RefreshCw className="w-6 h-6 animate-spin text-cyan-500" />
              <p className="text-xs text-slate-500 font-medium">Analizando perfil…</p>
            </div>
          ) : deepDive ? (
            <>
              {/* Profile Card Header */}
              <div className="p-6 rounded-2xl bg-white/90 dark:bg-slate-900/90 border border-slate-200/80 dark:border-slate-800/80 backdrop-blur-xl shadow-xs space-y-5">
                {/* Fila 1: ícono de la perspectiva + nombre completo (sin recortar) */}
                <div className="flex items-start gap-3.5 min-w-0">
                  {(() => {
                    const Icono = MODOS[activeMode].icono;
                    return (
                      <Icono
                        key={`${activeMode}-${deepDive.name}`}
                        aria-hidden="true"
                        strokeWidth={2}
                        className={`titulo-icono mt-1 h-7 w-7 shrink-0 ${MODOS[activeMode].tinta}`}
                      />
                    );
                  })()}
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-slate-500 dark:text-slate-400">
                      {activeMode === 'actores' && 'Actor monitoreado'}
                      {activeMode === 'medios' && 'Medio de comunicación'}
                      {activeMode === 'temas' && 'Tema de agenda pública'}
                    </p>
                    <h3 className="text-[22px] leading-tight font-semibold tracking-[-0.02em] text-slate-900 dark:text-white break-words">
                      {deepDive.name}
                    </h3>
                  </div>
                </div>

                {/* Fila 2: acciones, separadas del título como en la barra del monitor global */}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 dark:border-slate-800 pt-4 no-print-pdf">
                  {onToggleFacebook && (
                    <FacebookToggle active={Boolean(incluirFacebook)} onToggle={onToggleFacebook} />
                  )}
                  <button
                    type="button"
                    disabled={generatingPdf}
                    onClick={handleExportPoliticalPdf}
                    className={pdfSuccess ? BTN_EXITO : BTN_PRIMARIO}
                    title="Descargar reporte en PDF exactamente como se visualiza este módulo"
                  >
                    {generatingPdf ? (
                      <>
                        <RefreshCw className="w-4 h-4 animate-spin motion-reduce:animate-none" />
                        <span>Generando PDF...</span>
                      </>
                    ) : pdfSuccess ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-emerald-200" />
                        <span>¡Reporte Descargado!</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4" />
                        <span>Generar Reporte PDF</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Sub-Navigation Tabs: Gráficos de Análisis Político vs Expediente de Notas */}
                <div className="no-print-pdf border-b border-slate-100 dark:border-slate-800 pb-4">
                <div role="tablist" aria-label="Vista del detalle" className={SEG_CONTENEDOR}>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeDetailTab === 'charts'}
                    onClick={() => setActiveDetailTab('charts')}
                    className={segItem(activeDetailTab === 'charts')}
                  >
                    <BarChart3 className="w-4 h-4" />
                    <span>Gráficos de Análisis Político & Gubernamental</span>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeDetailTab === 'notes'}
                    onClick={() => setActiveDetailTab('notes')}
                    className={segItem(activeDetailTab === 'notes')}
                  >
                    <FileText className="w-4 h-4" />
                    <span>Expediente de Notas ({deepDive.recentNotes.length})</span>
                  </button>
                </div>
                </div>

                {/* Tab 1: Gráficos de Análisis Político & Gubernamental */}
                {activeDetailTab === 'charts' ? (
                  <div className="space-y-6">
                    <PoliticalAnalysisCharts
                      mode={activeMode}
                      deepDive={deepDive}
                      allEntities={data[activeMode]}
                      dateRange={dateRange}
                      filters={filters}
                      onSelectEntity={(name) => setSelectedEntityName(name)}
                      onNavigateToGlobal={() => {
                        const typeMap: Record<PerspectiveMode, 'actor' | 'medio' | 'tema'> = {
                          actores: 'actor',
                          medios: 'medio',
                          temas: 'tema'
                        };
                        onSelectEntityFilter(
                          typeMap[activeMode],
                          deepDive.name,
                          dateRange.preset !== 'all' ? dateRange : undefined
                        );
                      }}
                    />

                    {/* Quick Preview of Recent Notes with shortcut to full dossier */}
                    <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Últimas Notas Registradas de {deepDive.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setActiveDetailTab('notes')}
                          className="text-xs font-semibold text-cyan-600 dark:text-cyan-400 hover:underline flex items-center gap-1 cursor-pointer"
                        >
                          Ver todas las {deepDive.recentNotes.length} notas <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                        {deepDive.recentNotes.slice(0, 4).map((note) => (
                          <div
                            key={note.id}
                            onClick={() => onOpenRecord(note)}
                            className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200/60 dark:border-slate-700/50 hover:border-cyan-500/50 transition-all cursor-pointer space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-1 text-[11px]">
                              <div className="flex items-center gap-1.5 truncate">
                                {getSentimentBadge(note.calificacion)}
                                <span className="font-semibold text-slate-700 dark:text-slate-300 truncate">{note.medio}</span>
                              </div>
                              <span className="text-slate-400 font-mono text-[10px] shrink-0">{note.fecha}</span>
                            </div>
                            <h5 className="text-xs font-bold text-slate-900 dark:text-white line-clamp-1">
                              {note.titulo || note.resumen}
                            </h5>
                            <div className="flex items-center justify-between pt-0.5 text-[10px]">
                              <span className="text-slate-500 dark:text-slate-400 truncate">
                                {note.reportero && note.reportero.toLowerCase() !== 'redacción' ? note.reportero : ''}
                              </span>
                              {note.link && (
                                <a
                                  href={note.link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={(e) => e.stopPropagation()}
                                  className="inline-flex items-center gap-1 font-bold text-cyan-600 dark:text-cyan-400 hover:text-cyan-500 hover:underline shrink-0"
                                  title="Abrir nota original en el portal"
                                >
                                  <span>Ver nota</span>
                                  <ExternalLink className="w-2.5 h-2.5" />
                                </a>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  /* Tab 2: Expediente de Notas & Ficha Detallada */
                  <div className="space-y-5">
                    {/* KPI Metrics for this Entity */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/50">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                          Total Notas
                        </span>
                        <span className="text-xl font-bold font-mono text-slate-900 dark:text-white">
                          {deepDive.total.toLocaleString()}
                        </span>
                      </div>

                      <div className="p-3.5 rounded-xl bg-emerald-500/5 dark:bg-emerald-500/10 border border-emerald-500/20">
                        <span className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 block mb-1">
                          Positivas
                        </span>
                        <span className="text-xl font-bold font-mono text-emerald-700 dark:text-emerald-400">
                          {deepDive.pos.toLocaleString()}
                        </span>
                      </div>

                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/50">
                        <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 block mb-1">
                          Neutrales
                        </span>
                        <span className="text-xl font-bold font-mono text-slate-700 dark:text-slate-300">
                          {deepDive.neu.toLocaleString()}
                        </span>
                      </div>

                      <div className="p-3.5 rounded-xl bg-rose-500/5 dark:bg-rose-500/10 border border-rose-500/20">
                        <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400 block mb-1">
                          Negativas (Riesgo)
                        </span>
                        <span className="text-xl font-bold font-mono text-rose-700 dark:text-rose-400">
                          {deepDive.neg.toLocaleString()}
                        </span>
                      </div>
                    </div>

                    {/* Secondary breakdown tags */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                      {/* Secondary 1 */}
                      <div className="p-4 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2.5">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {activeMode === 'actores' && 'Temas Predominantes'}
                          {activeMode === 'medios' && 'Temas más Cubiertos'}
                          {activeMode === 'temas' && 'Actores más Mencionados'}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {deepDive.secondary.length > 0 ? (
                            deepDive.secondary.map((s) => (
                              <span
                                key={s.label}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                              >
                                <span>{s.label}</span>
                                <span className="text-[10px] font-mono text-cyan-600 dark:text-cyan-400 font-bold">
                                  {s.count}
                                </span>
                              </span>
                            ))
                          ) : (
                            <span className="text-xs text-slate-400">Sin datos registrados</span>
                          )}
                        </div>
                      </div>

                      {/* Secondary 2 */}
                      <div className="p-4 rounded-xl border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-2.5">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          {activeMode === 'actores' && 'Medios con Mayor Cobertura'}
                          {activeMode === 'medios' && 'Reporteros más Activos'}
                          {activeMode === 'temas' && 'Medios con Mayor Difusión'}
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {deepDive.extra.length > 0 ? (
                            deepDive.extra.map((e) => (
                              <span
                                key={e.label}
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                              >
                                <span>{e.label}</span>
                                <span className="text-[10px] font-mono text-cyan-600 dark:text-cyan-400 font-bold">
                                  {e.count}
                                </span>
                              </span>
                            ))
                          ) : (
                            <span className="text-xs text-slate-400">Sin datos registrados</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Feed of Recent Notes for this Entity */}
                    <div className="space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex items-center justify-between px-1">
                        <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Notas Recientes de {deepDive.name} ({deepDive.recentNotes.length})
                        </span>
                        <span className="text-[11px] text-slate-400">
                          Ordenado por fecha más reciente
                        </span>
                      </div>

                      <div className="space-y-2.5">
                        {deepDive.recentNotes.map((note) => (
                          <div
                            key={note.id}
                            onClick={() => onOpenRecord(note)}
                            className="p-4 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/70 dark:border-slate-800/70 hover:border-cyan-500/50 hover:bg-white dark:hover:bg-slate-800/70 transition-all cursor-pointer shadow-xs space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                {getSentimentBadge(note.calificacion)}
                                <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                                  {note.medio}
                                </span>
                                {note.tema && (
                                  <span className="px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 text-[10px] font-bold">
                                    {note.tema}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-xs text-slate-400 font-mono">
                                <Calendar className="w-3.5 h-3.5" />
                                <span>{note.fecha}</span>
                              </div>
                            </div>

                            <h4 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-1">
                              {note.titulo || note.resumen}
                            </h4>

                            <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                              {note.resumen}
                            </p>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800/60">
                              <span>Reportero: <strong className="text-slate-600 dark:text-slate-300 font-semibold">{note.reportero}</strong></span>
                              <div className="flex items-center gap-2.5">
                                {note.link && (
                                  <a
                                    href={note.link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="inline-flex items-center gap-1 h-7 px-3 rounded-full bg-cyan-600/10 hover:bg-cyan-600/15 dark:bg-cyan-400/10 dark:hover:bg-cyan-400/15 text-cyan-800 dark:text-cyan-300 font-semibold text-xs transition-colors active:scale-[0.97] motion-reduce:active:scale-100"
                                    title="Abrir enlace original de la nota"
                                  >
                                    <span>Ver nota</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                                <span className="text-slate-500 dark:text-slate-400 font-semibold hover:text-cyan-600 dark:hover:text-cyan-400 hover:underline flex items-center gap-1">
                                  Ver ficha completa <ChevronRight className="w-3.5 h-3.5" />
                                </span>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="p-12 rounded-2xl bg-white/80 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800/80 text-center text-xs text-slate-400">
              Seleccione una entidad del directorio para ver su lectura especializada.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
