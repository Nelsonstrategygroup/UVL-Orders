"use client";

// Toast messages (SPEC 3): quick actions show a toast with an Undo button
// for 30 seconds (Lucas, 10/22/26: 6 was too short). Plain messages disappear sooner.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

/** `ms`: how long an Undo stays (default 30 seconds). */
type ToastFn = (message: string, undo?: () => void, ms?: number) => void;
const Ctx = createContext<ToastFn>(() => {});

export const UNDO_MS = 30000;
const PLAIN_MS = 2200;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<{ id: number; message: string; undo?: () => void } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback<ToastFn>((message, undo, ms) => {
    if (timer.current) clearTimeout(timer.current);
    const id = Date.now();
    setToast({ id, message, undo });
    timer.current = setTimeout(() => setToast((t) => (t?.id === id ? null : t)), undo ? (ms ?? UNDO_MS) : PLAIN_MS);
  }, []);

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  return (
    <Ctx.Provider value={show}>
      {children}
      <div aria-live="polite" role="status">
        {toast && (
          <div className="toast">
            <span>{toast.message}</span>
            {toast.undo && (
              <button
                type="button"
                className="min-h-[44px] rounded-md border border-linen px-3 font-semibold"
                onClick={() => {
                  const u = toast.undo!;
                  setToast(null);
                  u();
                }}
              >
                Undo
              </button>
            )}
            {toast.undo && (
              // It stays 30 seconds, so it can be closed sooner (it sits over the week picker).
              <button type="button" className="min-h-[44px] px-2 text-linen" aria-label="Close" onClick={() => setToast(null)}>
                &#10005;
              </button>
            )}
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}

export function useToast(): ToastFn {
  return useContext(Ctx);
}
