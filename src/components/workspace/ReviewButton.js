"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";

const GarmentReview = dynamic(() => import("./GarmentReview"), { ssr: false });

export default function ReviewButton({ children, disabled, className, ...review }) {
  const [open, setOpen] = useState(false);
  return <>
    <button type="button" className={className} aria-haspopup="dialog" disabled={disabled}
      onClick={() => setOpen(true)}>{children}</button>
    {open && createPortal(
      <GarmentReview key={[review.sourceUrl, review.resultUrl].join("|")} {...review} onClose={() => setOpen(false)} />,
      document.body
    )}
  </>;
}
