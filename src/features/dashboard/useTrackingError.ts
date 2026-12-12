import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";

/** Keep failures visible if the user changes tables before a write finishes. */
export function useTrackingError(scope: string) {
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const report = useCallback((message: string | null) => {
    if (mounted.current) setError(message);
    else if (message) toast.error(`Change failed for ${scope}`, { description: message, duration: Infinity, closeButton: true });
  }, [scope]);
  return [error, report] as const;
}
