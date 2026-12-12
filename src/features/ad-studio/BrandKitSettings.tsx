/**
 * Brand section of a client's settings (Ad Studio US-007). Staff only: the Settings page shows it
 * to builders and employees and never in client preview, and the row rules refuse clients anyway.
 *
 * Shows and edits the client's brand kit: colors, logo, button styles and fonts (each with a live
 * preview line in its own font). Staff upload font files (woff2, woff, otf, ttf) and a logo into
 * the private brand-assets bucket, and can upload the HQ extractor's brand-kit.json to fill or
 * refresh colors, buttons, logo and font roles. The References section (US-010) holds the
 * client's saved reference images for Ad Studio.
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ChangeEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { BRAND_ASSETS_BUCKET, loadBrandFont } from "@/lib/brand-fonts";
import { getBrandKit, registeredFamily, saveBrandKit, type BrandFont, type BrandKit, type MissingBrandFont } from "@/lib/brandKits";
import {
  aliasFamily,
  extOf,
  familyFromFileName,
  FONT_TYPES,
  fontFileProblem,
  LOGO_TYPES,
  logoFileProblem,
  missingFonts,
  parseKitJson,
  safeFileName,
  weightFromFileName,
} from "@/lib/brandKitParse";
import { ReferenceLibrarySettings } from "./ReferenceLibrarySettings";

const BUTTON_PROPS: (keyof CSSProperties)[] = ["backgroundColor", "color", "borderRadius", "padding", "fontSize", "fontWeight", "border", "textTransform", "letterSpacing"];

function emptyKit(accountId: string): BrandKit {
  return { account_id: accountId, colors: [], fonts: [], missing_fonts: [], logo_path: null, buttons: {}, source: "manual", source_ref: null };
}

/** Drop missing weights that a font now covers. */
function stillMissing(missing: MissingBrandFont[], fonts: BrandFont[]): MissingBrandFont[] {
  return missing.filter((m) => {
    const fam = aliasFamily(m.family, [...new Set(fonts.map((f) => f.family))]);
    return !fonts.some((f) => {
      if (f.family !== fam) return false;
      if (f.weight.includes(" ")) {
        const [lo, hi] = f.weight.split(" ").map(Number);
        return Number(m.weight) >= lo && Number(m.weight) <= hi;
      }
      return f.weight === m.weight;
    });
  });
}

export function BrandKitSettings({ accountId, accountName }: { accountId: string; accountName: string }) {
  const [kit, setKit] = useState<BrandKit | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [fontState, setFontState] = useState<Record<string, "loading" | "loaded" | "error">>({});
  const fontInput = useRef<HTMLInputElement>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const jsonInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    setKit(null);
    setLoadError(null);
    getBrandKit(accountId)
      .then((k) => !cancelled && setKit(k ?? emptyKit(accountId)))
      .catch((e: unknown) => !cancelled && setLoadError(e instanceof Error ? e.message : String(e)));
    return () => {
      cancelled = true;
    };
  }, [accountId]);

  // Live previews: load every font of the kit.
  useEffect(() => {
    if (!kit) return;
    for (const f of kit.fonts) {
      const key = f.storage_path;
      setFontState((s) => (s[key] ? s : { ...s, [key]: "loading" }));
      loadBrandFont(registeredFamily(accountName, f), f.storage_path, { weight: f.weight, style: f.style })
        .then(() => setFontState((s) => ({ ...s, [key]: "loaded" })))
        .catch(() => setFontState((s) => ({ ...s, [key]: "error" })));
    }
  }, [kit, accountName]);

  useEffect(() => {
    if (!kit?.logo_path) {
      setLogoUrl(null);
      return;
    }
    let cancelled = false;
    supabase.storage
      .from(BRAND_ASSETS_BUCKET)
      .createSignedUrl(kit.logo_path, 3600)
      .then(({ data }) => !cancelled && setLogoUrl(data?.signedUrl ?? null));
    return () => {
      cancelled = true;
    };
  }, [kit?.logo_path]);

  const save = useCallback(
    async (next: BrandKit, message: string) => {
      setSaving(true);
      setProblem(null);
      try {
        const saved = await saveBrandKit(next);
        setKit(saved);
        toast.success(message);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        setProblem(msg);
        toast.error(msg);
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  const upload = async (path: string, file: Blob, contentType: string) => {
    const { error } = await supabase.storage.from(BRAND_ASSETS_BUCKET).upload(path, file, { contentType, upsert: true });
    if (error) throw new Error(`Upload failed: ${error.message}`);
  };

  const onFonts = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (!kit || files.length === 0) return;
    const refused = files.map(fontFileProblem).filter((p): p is string => !!p);
    if (refused.length) {
      setProblem(refused.join(" "));
      toast.error(refused[0]);
      return;
    }
    setSaving(true);
    try {
      const families = [...new Set(kit.fonts.map((f) => f.family))];
      const added: BrandFont[] = [];
      for (const file of files) {
        const name = safeFileName(file.name);
        const path = `${accountId}/fonts/${name}`;
        await upload(path, file, FONT_TYPES[extOf(name)]);
        const family = aliasFamily(familyFromFileName(name), families);
        const sameFamily = kit.fonts.find((f) => f.family === family);
        added.push({
          family,
          role: sameFamily?.role ?? (kit.fonts.length === 0 && added.length === 0 ? "display" : "body"),
          weight: weightFromFileName(name) ?? "400",
          style: /italic/i.test(name) ? "italic" : "normal",
          storage_path: path,
          file_name: name,
        });
      }
      const fonts = [...kit.fonts.filter((f) => !added.some((a) => a.storage_path === f.storage_path)), ...added];
      setSaving(false);
      await save({ ...kit, fonts, missing_fonts: stillMissing(kit.missing_fonts, fonts), source: "upload" }, `Added ${added.length} font file${added.length === 1 ? "" : "s"}`);
    } catch (err) {
      setSaving(false);
      const msg = err instanceof Error ? err.message : String(err);
      setProblem(msg);
      toast.error(msg);
    }
  };

  const onLogo = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!kit || !file) return;
    const refused = logoFileProblem(file);
    if (refused) {
      setProblem(refused);
      toast.error(refused);
      return;
    }
    try {
      const ext = extOf(file.name);
      const path = `${accountId}/logo/logo${ext}`;
      await upload(path, file, LOGO_TYPES[ext]);
      await save({ ...kit, logo_path: path, source: "upload" }, "Logo saved");
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setProblem(msg);
      toast.error(msg);
    }
  };

  const onKitJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!kit || !file) return;
    try {
      if (extOf(file.name) !== ".json") throw new Error(`${file.name} is not a JSON file. Upload the brand-kit.json the HQ extractor wrote.`);
      const parsed = parseKitJson(await file.text());
      let logoPath = kit.logo_path;
      if (parsed.logoSvg) {
        logoPath = `${accountId}/logo/logo.svg`;
        await upload(logoPath, new Blob([parsed.logoSvg], { type: "image/svg+xml" }), "image/svg+xml");
      }
      const families = [...new Set(kit.fonts.map((f) => f.family))];
      const display = parsed.display ? aliasFamily(parsed.display, families) : null;
      const body = parsed.body ? aliasFamily(parsed.body, families) : null;
      const fonts = kit.fonts.map((f) => ({ ...f, role: f.family === display ? "display" as const : f.family === body ? "body" as const : f.role }));
      await save(
        {
          ...kit,
          colors: parsed.colors.length ? parsed.colors : kit.colors,
          buttons: Object.keys(parsed.buttons).length ? parsed.buttons : kit.buttons,
          logo_path: logoPath,
          fonts,
          missing_fonts: missingFonts(parsed.kit, fonts),
          source: "extractor",
          source_ref: file.name,
        },
        "Brand kit updated from the extractor file",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setProblem(msg);
      toast.error(msg);
    }
  };

  if (loadError) return <p className="text-sm text-destructive">Could not load the brand kit: {loadError}</p>;
  if (!kit) return <p className="text-sm text-muted-foreground">Loading the brand kit…</p>;

  const setColor = (i: number, patch: Partial<{ name: string; hex: string }>) =>
    setKit({ ...kit, colors: kit.colors.map((c, j) => (j === i ? { ...c, ...patch } : c)) });

  return (
    <div className="max-w-3xl space-y-6" data-testid="brand-settings">
      <div className="glass-panel space-y-2 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-body text-[15px] font-semibold">Brand kit: {accountName}</h2>
            <p className="text-[12px] text-muted-foreground">
              Used by Ad Studio for this client. Source: {kit.source}
              {kit.source_ref ? ` (${kit.source_ref})` : ""}
              {kit.updated_at ? ` · updated ${new Date(kit.updated_at).toLocaleString()}` : ""}
            </p>
          </div>
          <div className="flex gap-2">
            <input ref={jsonInput} type="file" accept=".json,application/json" className="hidden" onChange={onKitJson} data-testid="brand-json-input" />
            <Button size="sm" variant="outline" onClick={() => jsonInput.current?.click()} disabled={saving}>
              Upload brand-kit.json
            </Button>
          </div>
        </div>
        {problem && (
          <p className="text-sm text-destructive" role="alert" data-testid="brand-settings-problem">
            {problem}
          </p>
        )}
      </div>

      {/* Colors */}
      <section className="glass-panel space-y-3 p-6">
        <h3 className="font-body text-[14px] font-semibold">Colors</h3>
        <div className="space-y-2">
          {kit.colors.map((c, i) => (
            <div key={i} className="flex items-center gap-2" data-testid="brand-color">
              <input aria-label={`Color ${i + 1}`} type="color" value={/^#[0-9a-f]{6}$/i.test(c.hex) ? c.hex : "#000000"} onChange={(e) => setColor(i, { hex: e.target.value })} />
              <input aria-label={`Hex of color ${i + 1}`} className="h-8 w-28 rounded-md border bg-background px-2 font-data text-[13px]" value={c.hex} onChange={(e) => setColor(i, { hex: e.target.value.trim() })} />
              <input aria-label={`Name of color ${i + 1}`} className="h-8 flex-1 rounded-md border bg-background px-2 text-[13px]" value={c.name} onChange={(e) => setColor(i, { name: e.target.value })} />
              <button type="button" aria-label={`Remove color ${i + 1}`} className="px-2 text-destructive" onClick={() => setKit({ ...kit, colors: kit.colors.filter((_, j) => j !== i) })}>
                ×
              </button>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setKit({ ...kit, colors: [...kit.colors, { name: "New color", hex: "#000000" }] })}>
            Add color
          </Button>
          <Button
            size="sm"
            disabled={saving}
            data-testid="brand-colors-save"
            onClick={() => {
              const bad = kit.colors.find((c) => !/^#[0-9a-f]{3,8}$/i.test(c.hex));
              if (bad) {
                setProblem(`${bad.hex} is not a hex color like #003057.`);
                return;
              }
              void save({ ...kit, colors: kit.colors.map((c) => ({ ...c, hex: c.hex.toLowerCase() })), source: "manual" }, "Colors saved");
            }}
          >
            Save colors
          </Button>
        </div>
      </section>

      {/* Logo */}
      <section className="glass-panel space-y-3 p-6">
        <h3 className="font-body text-[14px] font-semibold">Logo</h3>
        {logoUrl ? (
          <img src={logoUrl} alt={`${accountName} logo`} className="max-h-16 max-w-xs object-contain" data-testid="brand-logo" />
        ) : (
          <p className="text-[13px] text-muted-foreground">No logo yet.</p>
        )}
        <input ref={logoInput} type="file" accept=".svg,.png,.jpg,.jpeg,.webp" className="hidden" onChange={onLogo} data-testid="brand-logo-input" />
        <Button size="sm" variant="outline" onClick={() => logoInput.current?.click()} disabled={saving}>
          Upload logo
        </Button>
      </section>

      {/* Buttons */}
      <section className="glass-panel space-y-3 p-6">
        <h3 className="font-body text-[14px] font-semibold">Button styles</h3>
        {Object.keys(kit.buttons).length === 0 && <p className="text-[13px] text-muted-foreground">No button styles yet. Upload a brand-kit.json to fill them.</p>}
        <div className="flex flex-wrap items-center gap-4">
          {Object.entries(kit.buttons).map(([name, style]) => {
            const css: CSSProperties = {};
            for (const p of BUTTON_PROPS) if (typeof style[p as string] === "string") (css as Record<string, string>)[p as string] = style[p as string];
            return (
              <div key={name} className="space-y-1 text-center" data-testid="brand-button">
                <span className="inline-block" style={{ ...css, fontFamily: kit.fonts[0] ? `"${registeredFamily(accountName, kit.fonts[0])}"` : undefined }}>
                  {style.label_sample ?? name}
                </span>
                <p className="text-[11px] text-muted-foreground">{name}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Fonts */}
      <section className="glass-panel space-y-3 p-6">
        <h3 className="font-body text-[14px] font-semibold">Fonts</h3>
        {kit.fonts.length === 0 && <p className="text-[13px] text-muted-foreground">No font files yet.</p>}
        <ul className="space-y-3">
          {kit.fonts.map((f) => {
            const fam = registeredFamily(accountName, f);
            const state = fontState[f.storage_path];
            return (
              <li key={f.storage_path} className="flex flex-wrap items-center gap-3 border-b pb-3 last:border-b-0">
                <p
                  className="min-w-[14rem] flex-1 text-[22px]"
                  data-testid="brand-font-preview"
                  data-family={fam}
                  data-state={state ?? "loading"}
                  style={{ fontFamily: `"${fam}", monospace`, fontWeight: f.weight.includes(" ") ? 400 : Number(f.weight), fontStyle: f.style }}
                >
                  {accountName} sleeps deeper. 0123
                </p>
                <span className="text-[12px] text-muted-foreground">
                  {f.family} {f.weight} {f.style !== "normal" ? f.style : ""} · {f.file_name ?? f.storage_path.split("/").pop()}
                  {state === "error" ? " · could not load" : ""}
                </span>
                <select
                  aria-label={`Role of ${f.family} ${f.weight}`}
                  className="h-8 rounded-full border bg-background px-2 text-[12px]"
                  value={f.role ?? "other"}
                  onChange={(e) =>
                    void save(
                      { ...kit, fonts: kit.fonts.map((x) => (x.family === f.family ? { ...x, role: e.target.value as BrandFont["role"] } : x)), source: "manual" },
                      "Font role saved",
                    )
                  }
                >
                  <option value="display">Headlines</option>
                  <option value="body">Body</option>
                  <option value="other">Other</option>
                </select>
                <button
                  type="button"
                  aria-label={`Remove ${f.family} ${f.weight}`}
                  className="px-2 text-destructive"
                  onClick={() => void save({ ...kit, fonts: kit.fonts.filter((x) => x.storage_path !== f.storage_path), source: "manual" }, "Font removed")}
                >
                  ×
                </button>
              </li>
            );
          })}
        </ul>
        {kit.missing_fonts.length > 0 && (
          <p className="text-[13px] text-amber-700" data-testid="brand-missing-fonts">
            No file yet for: {kit.missing_fonts.map((m) => `${m.family} ${m.weight}`).join(", ")}. Upload them to complete the kit.
          </p>
        )}
        <input ref={fontInput} type="file" multiple accept=".woff2,.woff,.otf,.ttf" className="hidden" onChange={onFonts} data-testid="brand-font-input" />
        <Button size="sm" variant="outline" onClick={() => fontInput.current?.click()} disabled={saving}>
          Upload font files
        </Button>
      </section>

      {/* References (US-010) */}
      <ReferenceLibrarySettings accountId={accountId} />
    </div>
  );
}
