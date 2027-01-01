import React, { useEffect, useRef } from "react";
import Plotly from "plotly.js-basic-dist-min";
import { useFilters } from "../state/FiltersContext";

/**
 * Reusable Plotly lifecycle wrapper (Blueprint Chapter 8).
 * Handles responsive resizing, theme-aware defaults, updates, and clean unmount.
 */
export default function PlotlyChart({ data, layout = {}, config = {}, style = {}, onPointClick }) {
  const containerRef = useRef(null);
  const clickRef = useRef(onPointClick);
  const { theme } = useFilters();
  clickRef.current = onPointClick;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const isDark = theme === "dark";
    const textColor = isDark ? "#e4e4e7" : "#18181b";
    const zeroLineColor = isDark ? "rgba(244, 244, 245, 0.18)" : "rgba(17, 17, 19, 0.16)";
    const { xaxis: layoutX = {}, yaxis: layoutY = {}, ...layoutRest } = layout;
    const axisDefaults = {
      showgrid: false,
      zerolinecolor: zeroLineColor,
    };

    const mergedLayout = {
      autosize: true,
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: "rgba(0,0,0,0)",
      font: { family: "Inter, system-ui, sans-serif", size: 12, color: textColor },
      margin: { t: 20, r: 20, b: 40, l: 50 },
      ...layoutRest,
      xaxis: { ...axisDefaults, ...layoutX, showgrid: false },
      yaxis: { ...axisDefaults, ...layoutY, showgrid: false },
    };

    const mergedConfig = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ["lasso2d", "select2d", "autoScale2d"],
      ...config,
    };

    Plotly.react(el, data, mergedLayout, mergedConfig);

    const handleClick = (event) => {
      const point = event?.points?.[0];
      if (point) clickRef.current?.(point);
    };
    el.on("plotly_click", handleClick);

    const observer = new ResizeObserver(() => {
      if (el) Plotly.Plots.resize(el);
    });
    observer.observe(el);

    return () => {
      el.removeAllListeners?.("plotly_click");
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
