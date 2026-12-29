import React, { useEffect, useRef } from "react";
import Plotly from "plotly.js-basic-dist-min";
import { useFilters } from "../state/FiltersContext";

/**
 * Reusable Plotly lifecycle wrapper (Blueprint Chapter 8).
 * Handles responsive resizing, theme-aware defaults, updates, and clean unmount.
 */
export default function PlotlyChart({ data, layout = {}, config = {}, style = {} }) {
  const containerRef = useRef(null);
  const { theme } = useFilters();

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const isDark = theme === "dark";
    const textColor = isDark ? "#e2e8f0" : "#1e293b";
    const gridColor = isDark ? "rgba(148, 163, 184, 0.14)" : "rgba(15, 23, 42, 0.08)";

    const mergedLayout = {
      autosize: true,
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(0,0,0,0)",
      font: { family: "Inter, system-ui, sans-serif", size: 12, color: textColor },
      margin: { t: 20, r: 20, b: 40, l: 50 },
      xaxis: { gridcolor: gridColor, zerolinecolor: gridColor, ...(layout.xaxis || {}) },
      yaxis: { gridcolor: gridColor, zerolinecolor: gridColor, ...(layout.yaxis || {}) },
      ...layout,
    };

    const mergedConfig = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"],
      ...config,
    };

    Plotly.react(el, data, mergedLayout, mergedConfig);

    const observer = new ResizeObserver(() => {
      if (el) Plotly.Plots.resize(el);
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [data, layout, config, theme]);

  useEffect(() => {
    const el = containerRef.current;
    return () => {
      if (el) Plotly.purge(el);
    };
  }, []);

  return <div ref={containerRef} style={{ width: "100%", height: "320px", ...style }} />;
}
