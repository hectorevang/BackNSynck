import React, { useState } from 'react';
import type { ThroughputPoint } from '../types.ts';

interface ThroughputChartProps {
  data: ThroughputPoint[];
}

export const ThroughputChart: React.FC<ThroughputChartProps> = ({ data }) => {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  const width = 680;
  const height = 190;
  const padLeft = 44;
  const padRight = 14;
  const padTop = 16;
  const padBottom = 28;
  const chartW = width - padLeft - padRight;
  const chartH = height - padTop - padBottom;

  const points = data.length > 0 ? data : [{ time: '--:--:--', mbps: 0, encryptedKb: 0 }];
  const maxVal = Math.max(20, ...points.map((p) => p.mbps)) * 1.15;

  const coords = points.map((p, idx) => {
    const x =
      points.length === 1
        ? padLeft + chartW / 2
        : padLeft + (idx / (points.length - 1)) * chartW;
    const y = padTop + chartH - (p.mbps / maxVal) * chartH;
    return { x, y, ...p };
  });

  const linePath = coords
    .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
    .join(' ');

  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(padTop + chartH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(padTop + chartH).toFixed(1)} Z`
      : '';

  const yTicks = [0, 0.33, 0.66, 1].map((ratio) => ({
    y: padTop + chartH - ratio * chartH,
    label: (maxVal * ratio).toFixed(0),
  }));

  const hovered = hoverIndex !== null ? coords[hoverIndex] : null;

  return (
    <div className="relative w-full">
      <div className="flex items-center justify-between mb-3 text-xs text-slate-500 dark:text-slate-400">
        <span>Flujo de cifrado y transferencia en tiempo real (MB/s)</span>
        {hovered ? (
          <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {hovered.time} · {hovered.mbps.toFixed(1)} MB/s · {hovered.encryptedKb} KB procesados
          </span>
        ) : (
          <span className="font-mono tabular-nums">
            Actual: {(points[points.length - 1]?.mbps ?? 0).toFixed(1)} MB/s
          </span>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-[190px] overflow-visible select-none"
        role="img"
        aria-label="Gráfico de velocidad de cifrado y transferencia en tiempo real"
      >
        <defs>
          <linearGradient id="backsynckAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2563EB" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal hairline gridlines */}
        {yTicks.map((t, i) => (
          <g key={i}>
            <line
              x1={padLeft}
              y1={t.y}
              x2={width - padRight}
              y2={t.y}
              className="stroke-slate-200 dark:stroke-slate-800"
              strokeWidth="1"
            />
            <text
              x={padLeft - 8}
              y={t.y + 4}
              textAnchor="end"
              className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
            >
              {t.label}
            </text>
          </g>
        ))}

        {/* Area & line */}
        {areaPath && <path d={areaPath} fill="url(#backsynckAreaGrad)" />}
        {linePath && (
          <path
            d={linePath}
            fill="none"
            className="stroke-blue-600 dark:stroke-blue-500"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        )}

        {/* Interactive points & hover zones */}
        {coords.map((c, idx) => {
          const showLabel = idx === 0 || idx === coords.length - 1 || idx % 4 === 0;
          return (
            <g key={`${c.time}-${idx}`}>
              {showLabel && (
                <text
                  x={c.x}
                  y={height - 6}
                  textAnchor="middle"
                  className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono tabular-nums"
                >
                  {c.time.slice(0, 5)}
                </text>
              )}
              <circle
                cx={c.x}
                cy={c.y}
                r={hoverIndex === idx ? 4.5 : c.mbps > 0 ? 2.5 : 0}
                className="fill-blue-600 dark:fill-blue-400 stroke-white dark:stroke-slate-900"
                strokeWidth="1.5"
              />
              <rect
                x={c.x - chartW / Math.max(points.length * 2, 1)}
                y={padTop}
                width={chartW / Math.max(points.length, 1)}
                height={chartH}
                fill="transparent"
                onMouseEnter={() => setHoverIndex(idx)}
                onMouseLeave={() => setHoverIndex(null)}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};
