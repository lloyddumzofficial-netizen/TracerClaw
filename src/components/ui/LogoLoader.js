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
      0%   { stroke-dashoffset: 3000; opacity: 0.3; }
      40%  { opacity: 1; }
      100% { stroke-dashoffset: 0; opacity: 1; }
    }
    @keyframes logo-pulse {
      0%, 100% { opacity: 0.6; }
      50%       { opacity: 1; }
    }
    .logo-loader-path {
      stroke-dasharray: 3000;
      stroke-dashoffset: 3000;
      animation: logo-draw 2s ease forwards, logo-pulse 2s ease 2s infinite;
    }
  ` : "";

  return (
    <>
      {animated && <style>{style}</style>}
      <svg
        width={size}
        height={size * (419.48 / 478.95)}
        viewBox="0 0 478.95 419.48"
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
                values={filled ? "-200 0; 530 0" : "-115 0; 510 0; 510 0"}
                keyTimes={filled ? undefined : "0; .78; 1"}
                begin={filled ? "-0.38s" : undefined}
                dur={filled ? "1.65s" : "3.6s"} repeatCount="indefinite" />
            </linearGradient>
          </defs>
        )}
        <g>
          <path
            className={animated ? "logo-loader-path" : undefined}
            d="M442.36,91.27c-30.08-43.42-79.9-78.38-132.56-86.69-31.07-4.9-61.33-3.13-92.83-3.45-49.93-.51-100.74.75-150.63-.07,16.03,40.18,38.19,56.79,77.62,75.94,9.72,4.72,22.25,8.02,32.14,12.34-.99-6.95-2.28-14.71-3.05-21.62,21.44-.43,42.88-.64,64.33-.64,27.68-.05,51.2-.9,77.83,8.15,98.26,33.37,124.31,162.02,53.26,234.99-8.82,9.13-18.84,17.01-29.79,23.44,18.45-46.69,16.82-83.63-2.02-130.99-2.59-6.51-8.16-16.26-12.91-21.25-16.43,8.52-23.86,14.22-32.64,31.41-13.07-29.19-34.67-51.53-63.87-64.52,9.7-19.02,17.12-21.25,37.05-24.63-.68-17.52-87.69-20.37-101.09-19.27C87.11,110.69,15.57,170.38,1.88,247.21c15.87-25.24,27.92-40.3,53.03-57.18,37.85-25.22,92.24-31.51,133.94-12.32,2.78-9.23,5.33-15.97,10.07-24.5-.91,18.11-.25,21.12,5.91,38.25,13.17,5.3,22.46,10.28,32.23,21.35,28.79,32.56,37,82.5,20.48,122.68-12.25,29.78-37.42,51.59-63.78,68.82-4.66,3.05-16.84,8.95-19.91,12.07l.46.91c10.56,1.84,39.44.98,51.77,1.08,62.53.5,107.53.98,161.35-36.63,47.05-32.88,76.79-77.77,87.21-134.63,9.61-52.37-1.9-112-32.27-155.82v-.02ZM201.47,142.73c-17.78-9.62-48.41-7.82-67.89-5.38-13.06,2.13-29.82,7.44-42.79,11.18,25.31-15.08,49.71-21.81,78.87-23.66,12.74-.8,26.23,1.08,38.94,2.53-3.45,6.1-4.97,8.54-7.13,15.32h0Z"
            style={pathPaint}
          />
          <path
            className={animated ? "logo-loader-path" : undefined}
            d="M191.35,202.41c-3.56,7.42-43.2,89.71-46.65,96.9,2.8,5.94,5.1,10.88,2.16,17.38-1.63,3.59-4.64,6.36-8.35,7.68-8.16,2.98-16.85-1.25-18.9-9.5-4.49-18.1,8.1-14.43,15.57-20.14,3.37-2.58,11.81-24.17,14.79-28.35,11.7-22.21,21.88-45.16,34.16-67.01-6.73,4.35-16.18,12.18-22.73,17.31l-48.15,38.12c-10.63,8.28-29.15,20.04-37.81,27.81-.63,23.6-1.23,48.41-4.86,71.68,19.18,11.01,43.17,21.73,63.86,33.15,11.65-13.89,40.36-33.63,56.07-45.22.71-38.66,1.2-133.56.84-139.81Z"
            style={{ ...pathPaint, animationDelay: "0.15s" }}
          />
          <path
            className={animated ? "logo-loader-path" : undefined}
            d="M66.55,363.26c19.06,11.09,43.25,22.93,62.95,32.76-3.27,7.39-6.49,14.79-9.66,22.22l-15.32-.24c-9.11-.02-58.01.66-63.27-1.63,1.86-7.31,20.85-44.17,25.3-53.1h0Z"
            style={{ ...pathPaint, animationDelay: "0.3s" }}
          />
        </g>
      </svg>
    </>
  );
}
