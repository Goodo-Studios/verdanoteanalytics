/**
 * Staff-only check that a client's private font loads under Verdanote's CSP (Ad Studio US-001).
 *
 * /ad-studio/font-check?family=Gilroy&path=<account>/fonts/Gilroy-Bold.otf&weight=700
 * Loads the file from the private brand-assets bucket with the staff session and renders a
 * sample line in it, with the result of document.fonts.check for the family.
 */
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { loadBrandFont } from "@/lib/brand-fonts";

type Status = { state: "loading" } | { state: "loaded"; check: boolean; computed: string } | { state: "error"; message: string };

const DEFAULT_FONT_CHECK = {
  family: "Bearaby Gilroy",
  path: "act_staging_bearaby/fonts/Gilroy-Bold.otf",
  weight: "700",
};

export default function BrandFontCheckPage() {
  const [params] = useSearchParams();
  const family = params.get("family") || DEFAULT_FONT_CHECK.family;
  const path = params.get("path") || DEFAULT_FONT_CHECK.path;
  const weight = params.get("weight") || DEFAULT_FONT_CHECK.weight;
  const [status, setStatus] = useState<Status>({ state: "loading" });

  useEffect(() => {
    let cancelled = false;
    setStatus({ state: "loading" });
    loadBrandFont(family, path, { weight })
      .then(() => {
        if (cancelled) return;
        const el = document.querySelector<HTMLElement>('[data-testid="brand-font-sample"]');
        setStatus({
          state: "loaded",
          check: document.fonts.check(`${weight} 16px "${family}"`),
          computed: el ? getComputedStyle(el).fontFamily : "",
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setStatus({ state: "error", message: err instanceof Error ? err.message : String(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [family, path, weight]);

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <div>
        <h1 className="text-xl font-semibold">Brand font check</h1>
        <p className="text-sm text-muted-foreground">
          Loads a client font from private storage with your session and shows it here.
        </p>
      </div>
      <p
        data-testid="brand-font-sample"
        className="text-4xl"
        style={{ fontFamily: `"${family}", monospace`, fontWeight: Number(weight) || 400 }}
      >
        Sleep deeper tonight. 0123456789
      </p>
      <dl className="grid grid-cols-[10rem_1fr] gap-y-1 text-sm">
        <dt className="text-muted-foreground">Family</dt>
        <dd>{family}</dd>
        <dt className="text-muted-foreground">File</dt>
        <dd className="break-all">{path}</dd>
        <dt className="text-muted-foreground">Result</dt>
        <dd data-testid="brand-font-status" data-state={status.state} data-check={status.state === "loaded" ? String(status.check) : ""}>
          {status.state === "loading" && "Loading..."}
          {status.state === "loaded" && (status.check ? "Loaded, document.fonts.check passes" : "Loaded, but document.fonts.check fails")}
          {status.state === "error" && `Could not load: ${status.message}`}
        </dd>
        {status.state === "loaded" && (
          <>
            <dt className="text-muted-foreground">Computed family</dt>
            <dd data-testid="brand-font-computed">{status.computed}</dd>
          </>
        )}
      </dl>
    </div>
  );
}
