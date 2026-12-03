'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * The submit button of a plain HTML form — signing in, signing out — that says
 * the click was received.
 *
 * Those forms post to a route and the browser follows the redirect it answers
 * with, which can take a moment on a cold server. Without a sign of life the
 * natural reaction is to click again, and a second sign-in counts against the
 * brute-force limit. So the button switches to its pending label and a second
 * submit of the same form is ignored. The form still works without JavaScript.
 *
 * A page restored from the back/forward cache comes back exactly as it was
 * left — mid-submit — so the button resets when that happens.
 */
export function SubmitButton({ children, pendingLabel, className }: {
  children: ReactNode;
  pendingLabel: string;
  className?: string;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const form = ref.current?.form;
    if (!form) return;
    let submitting = false;
    const onSubmit = (event: SubmitEvent) => {
      if (submitting) {
        event.preventDefault();
        return;
      }
      submitting = true;
      setPending(true);
    };
    const reset = () => {
      submitting = false;
      setPending(false);
    };
    form.addEventListener('submit', onSubmit);
    window.addEventListener('pageshow', reset);
    return () => {
      form.removeEventListener('submit', onSubmit);
      window.removeEventListener('pageshow', reset);
    };
  }, []);

  return (
    <button ref={ref} type="submit" aria-busy={pending || undefined} aria-disabled={pending || undefined} className={className}>
      {pending ? pendingLabel : children}
    </button>
  );
}
