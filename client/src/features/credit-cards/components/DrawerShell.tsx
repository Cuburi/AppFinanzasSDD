import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

const focusableSelector = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export type DrawerStep = { id: string; label: string };

/**
 * Modal drawer (full-screen sheet on phones): labelled dialog, focus moves to the step heading, Tab stays inside,
 * Escape closes, the page behind is inert and scroll-locked, and focus returns to the trigger (or the fallback) on close.
 */
export const DrawerShell = ({
  actions,
  children,
  closeLabel,
  currentStep,
  eyebrow,
  fallbackFocusId,
  onClose,
  steps,
  title,
  trigger,
}: {
  actions: ReactNode;
  children: ReactNode;
  closeLabel: string;
  currentStep: string;
  eyebrow: string;
  /** Element to focus on close when the trigger no longer exists (e.g. the Pagar button disappears once paid). */
  fallbackFocusId: string;
  onClose: () => void;
  steps: DrawerStep[];
  title: string;
  trigger: HTMLElement | null;
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const triggerRef = useRef(trigger);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Focus the step heading whenever the step changes (and on open).
  useEffect(() => {
    headingRef.current?.focus();
  }, [currentStep]);

  // Modal behaviour: scroll lock and an inert page behind; focus returns on close.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const appRoot = document.getElementById("root");
    appRoot?.setAttribute("inert", "");
    const returnTo = triggerRef.current;
    // Escape closes wherever the focus is (even on static text, where it falls back to the page).
    const closeOnEscape = (pressed: KeyboardEvent) => {
      if (pressed.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = previousOverflow;
      appRoot?.removeAttribute("inert");
      if (returnTo?.isConnected) returnTo.focus();
      else document.getElementById(fallbackFocusId)?.focus();
    };
  }, [fallbackFocusId]);

  const handleKeys = (keyEvent: ReactKeyboardEvent<HTMLDivElement>) => {
    if (keyEvent.key !== "Tab" || !dialogRef.current) return;
    const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(focusableSelector));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!first || !last) return;
    const active = document.activeElement;
    if (keyEvent.shiftKey && (active === first || active === headingRef.current || !dialogRef.current.contains(active))) {
      keyEvent.preventDefault();
      last.focus();
    } else if (!keyEvent.shiftKey && (active === last || !dialogRef.current.contains(active))) {
      keyEvent.preventDefault();
      first.focus();
    }
  };

  const stepIndex = steps.findIndex((step) => step.id === currentStep);

  return createPortal(
    <div className="credit-card-overlay" onKeyDown={handleKeys}>
      <div aria-labelledby="payment-drawer-title" aria-modal="true" className="credit-card-drawer" ref={dialogRef} role="dialog">
        <header className="credit-card-drawer-header">
          <div className="credit-card-drawer-top">
            <div>
              <p className="eyebrow" id="payment-drawer-title">{eyebrow}</p>
              <h2 ref={headingRef} tabIndex={-1}>{title}</h2>
            </div>
            <button aria-label={closeLabel} className="credit-card-drawer-close" onClick={onClose} type="button">
              <svg aria-hidden="true" focusable="false" height="20" viewBox="0 0 24 24" width="20">
                <path d="M6 6l12 12M18 6L6 18" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
              </svg>
            </button>
          </div>
          <ol aria-label="Pasos del pago" className="credit-card-steps">
            {steps.map((step, index) => (
              <li aria-current={index === stepIndex ? "step" : undefined} className={index === stepIndex ? "on" : index < stepIndex ? "done" : undefined} key={step.id}>{`${index + 1}. ${step.label}`}</li>
            ))}
          </ol>
        </header>
        <div className="credit-card-drawer-body">{children}</div>
        <footer className="credit-card-drawer-footer">{actions}</footer>
      </div>
    </div>,
    document.body,
  );
};
