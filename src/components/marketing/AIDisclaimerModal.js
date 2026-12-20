import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowRightIcon, ArrowUpRightIcon, ClockIcon, CopyrightIcon, LockKeyIcon, ShieldCheckIcon } from "@/components/icons";
import useDialogFocus from "@/hooks/useDialogFocus";
import "../shared/consent-surfaces.css";

const privacyPoints = [
  {
    icon: LockKeyIcon,
    label: "Private by default",
    text: "Your uploads are processed only to provide the tools you request. We do not sell your files or use them to train AI models.",
  },
  {
    icon: ClockIcon,
    label: "Short-term retention",
    text: "Project files remain available for up to three days, then are automatically removed from cloud storage.",
  },
  {
    icon: CopyrightIcon,
    label: "Creative ownership",
    text: "You retain the intellectual property and copyright to your original uploads and generated outputs.",
  },
];

export default function AIDisclaimerModal() {
  const [show, setShow] = useState(false);
  const [timeLeft, setTimeLeft] = useState(0);
  const dialogRef = useRef(null);
  useDialogFocus(show, dialogRef);

  // Start at the summary, even when the action is below the fold.
  useEffect(() => {
    if (show) dialogRef.current?.focus({ preventScroll: true });
  }, [show]);

  useEffect(() => {
    const hasSeen = localStorage.getItem("ai_disclaimer_seen");
    if (!hasSeen) setShow(true);
  }, []);

  useEffect(() => {
    if (!show || timeLeft <= 0) return;
    const timer = setInterval(() => setTimeLeft((previous) => previous - 1), 1000);
    return () => clearInterval(timer);
  }, [show, timeLeft]);

  const handleClose = () => {
    if (timeLeft > 0) return;
    localStorage.setItem("ai_disclaimer_seen", "true");
    window.dispatchEvent(new Event("desaynclaw:data-privacy-accepted"));
    setShow(false);
  };

  if (!show) return null;

  return (
    <div className="privacy-consent-overlay">
      <section
        ref={dialogRef}
        tabIndex={-1}
        data-home-native-scroll
        className="privacy-consent-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="privacy-consent-title"
        aria-describedby="privacy-consent-description"
      >
        <header className="privacy-consent-header">
          <p className="privacy-consent-kicker">Before you continue</p>
          <h2 id="privacy-consent-title">Your work stays yours.</h2>
          <p id="privacy-consent-description">
            How DesaynClaw handles your files and creative work.
          </p>
          <ShieldCheckIcon className="privacy-consent-mark" size={66} weight="duotone" aria-hidden="true" />
        </header>

        <div className="privacy-consent-points">
          {privacyPoints.map(({ icon: Icon, label, text }) => (
            <article className="privacy-consent-point" key={label}>
              <div className="privacy-consent-point-icon" aria-hidden="true">
                <Icon size={21} weight="duotone" />
              </div>
              <div>
                <h3>{label}</h3>
                <p>{text}</p>
              </div>
            </article>
          ))}
        </div>

        <div className="privacy-consent-footer">
          <button
            type="button"
            className="privacy-consent-accept"
            onClick={handleClose}
            disabled={timeLeft > 0}
          >
            <span>{timeLeft > 0 ? `Please read (${timeLeft}s)` : "I understand — continue"}</span>
            {timeLeft <= 0 && <ArrowRightIcon size={16} aria-hidden="true" />}
          </button>
          <Link href="/privacy">Privacy Policy <ArrowUpRightIcon size={14} aria-hidden="true" /></Link>
        </div>
      </section>
    </div>
  );
}
