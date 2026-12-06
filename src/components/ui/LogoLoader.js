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
          d="M92.62,29.29c-4.48-3.35-9.23-5.7-15.25-7.32C44.25,13.1,11.15,32.2,2.28,65.32c-9.14,34.12,9.96,67.22,44.09,76.36,27.1,7.26,53.21-1.88,70.17-21l26.1,6.99c36.13,9.68,69.96-8.15,79.11-42.27,9.14-34.12-10.23-66.21-46.36-75.9l-29.08-7.78c-18.29-4.9-27.46.58-32.02,17.65-4.56,17.07-10.65,41.07-18.39,69.97-5.11,19.07-22.93,29.36-42,24.25-18.07-4.84-28.36-22.66-23.51-40.73s22.39-27.35,40.46-22.51c6.03,1.61,11.51,5.24,14.44,10.32,6.1-2.67,11.45-6.62,13.6-14.64-3.82,2.21-8.1,2.13-11.11,1.33,9.64-3.87,15.81-10.83,17.5-21.13-5.09,2.94-8.64,4.14-12.65,3.06h0ZM146.95,33.09l19.63,5.26c20.07,5.38,30.9,21.19,26.06,39.26-4.84,18.07-22.12,26.35-42.2,20.97l-20.5-5.48c-3.94-1.05-5.38-3.55-4.32-7.48,4.32-16.17,8.62-32.29,12.7-47.54,1.41-5.29,4.46-6.11,8.63-4.99Z"
          fillRule="evenodd"
          pathLength={1}
          style={pathPaint}
        />
      </svg>
    </>
  );
}
