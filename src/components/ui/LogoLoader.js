"use client";

import { useId } from "react";

/**
 * LogoLoader — Lightweight animated logo loader.
 * Uses SVG stroke-dasharray draw-on animation instead of a spinner.
 * Drop-in replacement for <Loader2 className="animate-spin" /> in full-screen contexts.
 */
export default function LogoLoader({ size = 64, color = "#FFD700", decorative = false, animated = true, sweep = false, filled = false }) {
  const sweepId = useId();
  const stroke = sweep ? `url(#${sweepId})` : color;
  const strokeWidth = sweep ? 5 : 2;
  const sweepBase = filled ? color : "#929591";
  const sweepOpacity = filled ? .54 : undefined;
  const pathPaint = filled
    ? { fill: stroke }
    : { fill: "none", stroke, strokeMiterlimit: 10, strokeWidth };
  const style = animated ? `
    @keyframes logo-draw {
      0%   { stroke-dashoffset: 1; opacity: 0.3; }
      40%  { opacity: 1; }
      100% { stroke-dashoffset: 0; opacity: 1; }
    }
    @keyframes logo-pulse {
      0%, 100% { opacity: 0.6; }
      50%       { opacity: 1; }
    }
    .logo-loader-path {
      stroke-dasharray: 1;
      stroke-dashoffset: 1;
      animation: logo-draw 2s ease forwards, logo-pulse 2s ease 2s infinite;
    }
  ` : "";

  return (
    <>
      {animated && <style>{style}</style>}
      <svg
        width={size}
        height={size * (242.5 / 359.07)}
        viewBox="-5 -5 359.07 242.5"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden={decorative || undefined}
        aria-label={decorative ? undefined : "Loading…"}
        role={decorative ? undefined : "img"}
      >
        {sweep && (
          <defs>
            <linearGradient id={sweepId} gradientUnits="userSpaceOnUse" x1="0" y1="0"
              x2={filled ? 230 : 100} y2={filled ? 70 : 24}>
              <stop offset="0" stopColor={sweepBase} stopOpacity={sweepOpacity} />
              <stop offset={filled ? ".16" : ".34"} stopColor={sweepBase} stopOpacity={sweepOpacity} />
              <stop offset={filled ? ".43" : ".5"} stopColor={color} />
              {filled && <stop offset=".57" stopColor={color} />}
              <stop offset={filled ? ".84" : ".66"} stopColor={sweepBase} stopOpacity={sweepOpacity} />
              <stop offset="1" stopColor={sweepBase} stopOpacity={sweepOpacity} />
              <animateTransform attributeName="gradientTransform" type="translate"
                values={filled ? "-200 0; 390 0" : "-115 0; 390 0; 390 0"}
                keyTimes={filled ? undefined : "0; .78; 1"}
                begin={filled ? "-0.38s" : undefined}
                dur={filled ? "1.65s" : "3.6s"} repeatCount="indefinite" />
            </linearGradient>
          </defs>
        )}
        <path
          className={animated ? "logo-loader-path" : undefined}
          d="M144.34,53.46c-6.98-5.22-14.38-8.88-23.77-11.4C68.95,28.23,17.38,58,3.55,109.62c-14.25,53.18,15.52,104.75,68.71,119,42.23,11.32,82.93-2.93,109.36-32.73l40.67,10.9c56.31,15.09,109.02-12.7,123.28-65.88,14.25-53.18-15.94-103.19-72.25-118.28L228,10.5C199.5,2.86 185.2,11.4 178.1,38C171,64.6 161.5,102 149.44,147.04c-7.96,29.72-35.73,45.75-65.45,37.79-28.16-7.54-44.19-35.31-36.64-63.47s34.89-42.62,63.05-35.08c9.39,2.51,17.93,8.16,22.51,16.09,9.5-4.16,17.85-10.31,21.2-22.82-5.95,3.44-12.63,3.32-17.32,2.07,15.03-6.03,24.64-16.87,27.27-32.93-7.93,4.58-13.46,6.45-19.72,4.77ZM229,59.38L259.59,67.58c31.28,8.38,48.15,33.02,40.61,61.18-7.54,28.16-34.47,41.06-65.76,32.68L202.5,152.9Q193.3,150.44 195.76,141.24C202.5,116.04 209.2,90.92 215.55,67.16C217.75,58.92 222.5,57.64 229,59.38Z"
          fillRule="evenodd"
          pathLength={1}
          style={pathPaint}
        />
      </svg>
    </>
  );
}
