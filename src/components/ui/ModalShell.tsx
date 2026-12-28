import { useEffect, useRef, type KeyboardEventHandler, type ReactNode } from "react";

interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  cardClassName: string;
  backdropClassName?: string;
  children: ReactNode;
  closeOnEscape?: boolean;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
}

export function ModalShell({
  open,
  onClose,
  ariaLabel,
  cardClassName,
  backdropClassName = "modal-backdrop",
  children,
  closeOnEscape = true,
  onKeyDown,
}: ModalShellProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    if (closeOnEscape) {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          e.stopPropagation();
          onCloseRef.current();
        }
      };
      window.addEventListener("keydown", onKeyDown);
      return () => {
        window.removeEventListener("keydown", onKeyDown);
        if (prevFocus && prevFocus.isConnected) {
          prevFocus.focus({ preventScroll: true });
        }
      };
    }

    return () => {
      if (prevFocus && prevFocus.isConnected) {
        prevFocus.focus({ preventScroll: true });
      }
    };
  }, [open, closeOnEscape]);

  if (!open) return null;

  return (
    <div className={backdropClassName} onMouseDown={onClose}>
      <div
        ref={cardRef}
        className={cardClassName}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        {children}
      </div>
    </div>
  );
}
