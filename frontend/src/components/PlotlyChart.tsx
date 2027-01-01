import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { CellValue, ChartType } from '../types/dataset';

export interface PlotlyChartHandle {
  downloadPng: (filename: string) => Promise<void>;
}

interface PlotlyChartProps {
  chartType: ChartType;
  columns: string[];
  rows: CellValue[][];
  xCol: string;
  yCol: string;
  xLabel: string;
  yLabel: string;
  unit: string | null;
  isDark: boolean;
}

const LIGHT_COLORS = ['#4f46e5', '#0d9488', '#f59e0b', '#e11d48', '#2563eb', '#7c3aed', '#16a34a', '#ea580c'];
const DARK_COLORS = ['#818cf8', '#2dd4bf', '#fbbf24', '#fb7185', '#60a5fa', '#a78bfa', '#4ade80', '#fb923c'];

type PlotlyModule = typeof import('plotly.js-dist-min');
let plotlyPromise: Promise<PlotlyModule> | null = null;
function loadPlotly(): Promise<PlotlyModule> {
  if (!plotlyPromise) {
    plotlyPromise = import('plotly.js-dist-min').then((mod) => (mod.default ?? mod) as unknown as PlotlyModule);
  }
  return plotlyPromise;
}

export const PlotlyChart = forwardRef<PlotlyChartHandle, PlotlyChartProps>(function PlotlyChart(
  { chartType, columns, rows, xCol, yCol, xLabel, yLabel, unit, isDark },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [loadingLib, setLoadingLib] = useState(true);

  useImperativeHandle(ref, () => ({
    downloadPng: async (filename: string) => {
      if (!containerRef.current) return;
      const Plotly = await loadPlotly();
      const safeName = filename.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'chart';
      await Plotly.downloadImage(containerRef.current, {
        format: 'png',
        width: 1100,
        height: 620,
        filename: safeName,
      });
    },
  }));

  useEffect(() => {
    const el = containerRef.current;
    if (!el || chartType === 'table' || rows.length === 0) return;

    let cancelled = false;
    let observer: ResizeObserver | null = null;

    void loadPlotly().then((Plotly) => {
      if (cancelled || !containerRef.current) return;
      setLoadingLib(false);

      const xIdx = Math.max(0, columns.indexOf(xCol));
      const yIdx = columns.indexOf(yCol) >= 0 ? columns.indexOf(yCol) : Math.min(1, columns.length - 1);

      const xVals = rows.map((r) => (r[xIdx] === null || r[xIdx] === undefined ? 'Empty' : String(r[xIdx])));
      const yVals = rows.map((r) => {
        const v = r[yIdx];
        return typeof v === 'number' ? v : Number(v) || 0;
      });

      const palette = isDark ? DARK_COLORS : LIGHT_COLORS;
      const textColor = isDark ? '#e2e8f0' : '#334155';
      const gridColor = isDark ? 'rgba(148, 163, 184, 0.16)' : 'rgba(100, 116, 139, 0.18)';
      const bgColor = isDark ? '#0f172a' : '#ffffff';
      const yAxisTitle = unit ? `${yLabel} (${unit})` : yLabel;

      let trace: Record<string, unknown>;
      if (chartType === 'horizontal_bar') {
        trace = {
          type: 'bar',
          orientation: 'h',
          x: [...yVals].reverse(),
          y: [...xVals].reverse(),
          marker: { color: palette[0], opacity: 0.9 },
          hovertemplate: `%{y}: %{x:,.2f}${unit ? ` ${unit}` : ''}<extra></extra>`,
        };
      } else if (chartType === 'line' || chartType === 'area') {
        trace = {
          type: 'scatter',
          mode: 'lines+markers',
          x: xVals,
          y: yVals,
          fill: chartType === 'area' ? 'tozeroy' : 'none',
          line: { color: palette[0], width: 2.5 },
          marker: { color: palette[0], size: 6 },
          hovertemplate: `%{x}: %{y:,.2f}${unit ? ` ${unit}` : ''}<extra></extra>`,
        };
      } else if (chartType === 'pie' || chartType === 'donut') {
        trace = {
          type: 'pie',
          labels: xVals,
          values: yVals,
          hole: chartType === 'donut' ? 0.45 : 0,
          marker: { colors: palette },
          textinfo: 'label+percent',
          hovertemplate: `%{label}: %{value:,.2f}${unit ? ` ${unit}` : ''} (%{percent})<extra></extra>`,
        };
      } else if (chartType === 'scatter') {
        trace = {
          type: 'scatter',
          mode: 'markers',
          x: xVals,
          y: yVals,
          marker: { color: palette[1], size: 9, opacity: 0.85 },
          hovertemplate: `%{x}: %{y:,.2f}${unit ? ` ${unit}` : ''}<extra></extra>`,
        };
      } else {
        trace = {
          type: 'bar',
          x: xVals,
          y: yVals,
          marker: { color: palette[0], opacity: 0.92 },
          hovertemplate: `%{x}: %{y:,.2f}${unit ? ` ${unit}` : ''}<extra></extra>`,
        };
      }

      const isCircular = chartType === 'pie' || chartType === 'donut';
      const isHoriz = chartType === 'horizontal_bar';
      const maxLabelLen = xVals.reduce((acc, s) => Math.max(acc, s.length), 0);
      const dynamicHeight = isHoriz
        ? Math.max(320, Math.min(720, rows.length * 28 + 90))
        : 340;
      const horizLeftMargin = Math.min(260, Math.max(130, maxLabelLen * 7));
      const layout: Record<string, unknown> = {
        autosize: true,
        height: dynamicHeight,
        margin: isCircular
          ? { t: 22, r: 22, b: 28, l: 22 }
          : isHoriz
            ? { t: 18, r: 24, b: 56, l: horizLeftMargin }
            : { t: 18, r: 20, b: Math.min(140, Math.max(72, maxLabelLen * 3.5)), l: 68 },
        paper_bgcolor: bgColor,
        plot_bgcolor: bgColor,
        font: { color: textColor, size: 12, family: 'ui-sans-serif, system-ui, sans-serif' },
        showlegend: isCircular,
        legend: isCircular ? { orientation: 'h', y: -0.05 } : undefined,
        xaxis: isCircular
          ? undefined
          : {
              title: { text: isHoriz ? yAxisTitle : xLabel, standoff: 10 },
              gridcolor: gridColor,
              automargin: true,
              tickangle: !isHoriz && rows.length > 5 && maxLabelLen > 8 ? -35 : 0,
              dtick: !isHoriz ? 1 : undefined,
              type: !isHoriz && chartType !== 'scatter' ? 'category' : undefined,
            },
        yaxis: isCircular
          ? undefined
          : {
              title: { text: isHoriz ? xLabel : yAxisTitle, standoff: 10 },
              gridcolor: gridColor,
              automargin: true,
              dtick: isHoriz ? 1 : undefined,
              type: isHoriz ? 'category' : undefined,
            },
      };

      void Plotly.react(containerRef.current, [trace], layout, {
        responsive: true,
        displayModeBar: false,
      });

      observer = new ResizeObserver(() => {
        try {
          if (containerRef.current) Plotly.Plots.resize(containerRef.current);
        } catch {
          // Ignore resize during unmount
        }
      });
      observer.observe(containerRef.current);
    });

    return () => {
      cancelled = true;
      observer?.disconnect();
    };
  }, [chartType, columns, rows, xCol, yCol, xLabel, yLabel, unit, isDark]);

  useEffect(() => {
    const el = containerRef.current;
    return () => {
      if (el) {
        void loadPlotly().then((Plotly) => {
          try {
            Plotly.purge(el);
          } catch {
            // Ignore cleanup errors
          }
        });
      }
    };
  }, []);

  return (
    <div className="relative w-full min-w-0">
      {loadingLib && (
        <div className="flex h-[220px] items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-indigo-500" />
          Loading chart...
        </div>
      )}
      <div ref={containerRef} className="w-full min-w-0" />
    </div>
  );
});
