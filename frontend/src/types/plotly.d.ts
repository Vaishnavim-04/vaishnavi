declare module 'plotly.js-dist-min' {
  export interface PlotlyHTMLElement extends HTMLDivElement {
    data: unknown[];
    layout: Record<string, unknown>;
  }

  export function newPlot(
    root: HTMLElement,
    data: Record<string, unknown>[],
    layout?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<PlotlyHTMLElement>;

  export function react(
    root: HTMLElement,
    data: Record<string, unknown>[],
    layout?: Record<string, unknown>,
    config?: Record<string, unknown>
  ): Promise<PlotlyHTMLElement>;

  export function purge(root: HTMLElement): void;

  export function downloadImage(
    root: HTMLElement,
    opts: { format: 'png' | 'svg' | 'jpeg'; width?: number; height?: number; filename?: string }
  ): Promise<string>;

  export const Plots: {
    resize: (root: HTMLElement) => void;
  };
}
