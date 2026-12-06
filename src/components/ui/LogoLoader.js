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
  const emblemScale = 1.824;
  const strokeWidth = (sweep ? 5 : 2) / emblemScale;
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
        height={size * (155.02 / 234.05)}
        viewBox="-5 -5 234.05 155.02"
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
          transform={`scale(${emblemScale})`}
          d="M50.81,16.02c-2.47-1.81-5.04-3.13-8.39-4C24.27,7.14,6.12,17.61,1.24,35.81c-4.99,18.7,5.48,36.85,24.18,41.89,14.86,4,29.17-1.04,38.49-11.51l14.31,3.84c19.79,5.32,38.38-4.44,43.37-23.19,4.99-18.7-5.59-36.3-25.44-41.62l-15.96-4.28c-10.03-2.69-15.08.33-17.55,9.65-2.52,9.38-5.87,22.53-10.09,38.38-2.8,10.47-12.56,16.12-23.03,13.27-9.92-2.63-15.57-12.45-12.88-22.32,2.69-9.87,12.28-14.97,22.21-12.34,3.29.88,6.31,2.85,7.9,5.65,3.34-1.48,6.31-3.62,7.46-8.01-2.08,1.21-4.44,1.15-6.09.71,5.26-2.14,8.66-5.92,9.6-11.57-2.8,1.59-4.72,2.25-6.96,1.7h0l.05-.05ZM80.58,18.1l10.75,2.91c11.02,2.96,16.94,11.62,14.31,21.55-2.63,9.92-12.12,14.42-23.14,11.51l-11.24-3.02c-2.14-.6-2.96-1.92-2.36-4.11,2.36-8.88,4.72-17.71,6.96-26.04.77-2.91,2.47-3.34,4.72-2.74v-.05Z"
          fillRule="evenodd"
          pathLength={1}
          style={pathPaint}
        />
      </svg>
    </>
  );
}
