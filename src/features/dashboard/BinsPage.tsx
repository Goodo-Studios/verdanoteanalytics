// Production > Bins (US-026): the studio inventory by bin and shelf, built for the clean-out. A
// staff member walks the studio with a phone, scans a bin's label (its QR opens ?bin=CODE), adds
// what is inside with a photo, ticks off what is there and marks what has gone. The list view
// finds any item or bin; ?labels=all (or ?labels=CODE) prints labels with the bin name and a QR.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Camera, Check, ChevronLeft, Minus, Plus, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState, ErrorState, LoadingState, PageHeader, PageShell, SelectField, TextField } from "@/components/page-kit";
import { DashboardError } from "./api";
import { createProp } from "./propsApi";
import {
  loadInventory,
  markItem,
  moveItem,
  saveBin,
  saveClientProduct,
  saveProductItem,
  setPropInventory,
  signedPhotoUrls,
  uploadPhoto,
  type InventoryData,
} from "./inventoryApi";
import {
  BIN_KINDS,
  BIN_KIND_LABEL,
  CONDITIONS,
  PRODUCT_OUTCOMES,
  PROP_OUTCOMES,
  allEntries,
  binSummaries,
  checkedToday,
  entriesInBin,
  filterBins,
  findBin,
  normalizeBinCode,
  parseQuantity,
  productsForClient,
  searchEntries,
  type BinKind,
  type Condition,
  type InventoryEntry,
  type StorageBin,
} from "./inventoryModel";
import { errorText } from "./model";

const BinLabels = lazy(() => import("./BinLabels"));

function messageOf(e: unknown, fallback: string): string {
  if (e instanceof DashboardError) return errorText(e.code, e.message || fallback);
  return e instanceof Error ? e.message : fallback;
}

const conditionOptions = CONDITIONS.map((c) => ({ value: c, label: c }));
const NO_BIN = "none";

export default function BinsPage() {
  const [params] = useSearchParams();
  const [data, setData] = useState<InventoryData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await loadInventory());
      setLoadError(null);
    } catch (e) {
      setLoadError(messageOf(e, "Could not load the inventory."));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const binParam = params.get("bin");
  const labelsParam = params.get("labels");

  return (
    <PageShell data-testid="bins-page">
      {loadError ? (
        <ErrorState message={loadError} onRetry={() => void load()} />
      ) : !data ? (
        <LoadingState label="Loading bins" />
      ) : labelsParam ? (
        <Suspense fallback={<LoadingState label="Making labels" />}>
          <BinLabels bins={labelsParam === "all" ? data.bins.filter((b) => b.active) : data.bins.filter((b) => b.code.toUpperCase() === normalizeBinCode(labelsParam))} />
        </Suspense>
      ) : binParam ? (
        <BinView data={data} code={binParam} reload={load} />
      ) : (
        <BinsList data={data} reload={load} />
      )}
    </PageShell>
  );
}

// ---------------------------------------------------------------- list of bins

function BinsList({ data, reload }: { data: InventoryData; reload: () => Promise<void> }) {
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [adding, setAdding] = useState(false);
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<BinKind>("bin");
  const [area, setArea] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const entries = useMemo(() => allEntries(data.props, data.items, data.products, data.clients), [data]);
  const summaries = useMemo(() => filterBins(binSummaries(data.bins, entries), query, showInactive), [data.bins, entries, query, showInactive]);
  const found = useMemo(() => searchEntries(entries, data.bins, query).slice(0, 30), [entries, data.bins, query]);
  const noBin = useMemo(() => entriesInBin(entries, null).here.length, [entries]);
  const codeOf = useMemo(() => new Map(data.bins.map((b) => [b.id, b.code])), [data.bins]);

  const addBin = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) {
      setError("Type the bin's label, for example B12.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const bin = await saveBin(null, { code, kind, area: area.trim() || null, notes: null, active: true });
      setNotice(`Added ${BIN_KIND_LABEL[bin.kind].toLowerCase()} ${bin.code}.`);
      setCode("");
      setArea("");
      setAdding(false);
      await reload();
    } catch (err) {
      setError(messageOf(err, "The bin was not added."));
    }
    setBusy(false);
  };

  return (
    <>
      <PageHeader title="Bins" description="Every bin and shelf at the studio and what is in it. Open a bin to add items, take photos and tick off what is there." />
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <TextField label="Find an item or a bin" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, client or bin label" type="search" inputClassName="h-12 text-base" />

      {query.trim() && (
        <section aria-label="Items found" className="space-y-1">
          <h2 className="text-sm font-semibold">{found.length ? `Items (${found.length}${found.length === 30 ? "+" : ""})` : "No items match."}</h2>
          <ul className="divide-y rounded-lg border">
            {found.map((e) => (
              <li key={`${e.kind}-${e.id}`} className="flex items-center justify-between gap-2 p-3 text-sm">
                <span>
                  <span className="font-medium">{e.name}</span>
                  <span className="text-muted-foreground"> · {e.kind === "prop" ? "Prop" : "Product"}{e.client ? ` · ${e.client}` : ""}{e.quantity !== 1 ? ` · ${e.quantity}` : ""}</span>
                </span>
                <Link className="shrink-0 font-medium underline" to={{ search: `?bin=${encodeURIComponent(e.bin_id ? codeOf.get(e.bin_id) ?? NO_BIN : NO_BIN)}` }}>
                  {e.bin_id ? codeOf.get(e.bin_id) : "No bin"}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => { setAdding((v) => !v); setError(null); }}>{adding ? "Close" : "Add bin or shelf"}</Button>
        <Button asChild variant="outline">
          <Link to={{ search: "?labels=all" }}><Printer className="mr-1 h-4 w-4" aria-hidden />Print labels</Link>
        </Button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show retired bins
        </label>
      </div>

      {adding && (
        <form aria-label="Add a bin" onSubmit={(e) => void addBin(e)} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-4">
          <TextField label="Label" value={code} onChange={(e) => setCode(e.target.value)} placeholder="B12" autoFocus autoCapitalize="characters" inputClassName="h-11 text-base" />
          <SelectField label="Type" value={kind} onChange={(e) => setKind(e.target.value as BinKind)} options={BIN_KINDS.map((k) => ({ value: k, label: BIN_KIND_LABEL[k] }))} />
          <TextField label="Where (optional)" value={area} onChange={(e) => setArea(e.target.value)} placeholder="Back room, top shelf" inputClassName="h-11 text-base" />
          <div className="flex items-end">
            <Button type="submit" className="h-11 w-full" disabled={busy}>{busy ? "Adding..." : "Add"}</Button>
          </div>
        </form>
      )}

      {data.bins.length === 0 && <EmptyState title="No bins yet." description="Add the first bin or shelf, then print its label." />}
      {(data.bins.length > 0 || noBin > 0) && (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" aria-label="Bins">
          {summaries.map((s) => (
            <li key={s.bin.id}>
              <Link to={{ search: `?bin=${encodeURIComponent(s.bin.code)}` }} className="block h-full rounded-lg border p-3 hover:bg-muted" data-testid={`bin-card-${s.bin.code}`}>
                <div className="text-xl font-semibold">{s.bin.code}</div>
                <div className="text-xs text-muted-foreground">{BIN_KIND_LABEL[s.bin.kind]}{s.bin.area ? ` · ${s.bin.area}` : ""}{s.bin.active ? "" : " · retired"}</div>
                <div className="mt-1 text-sm">{s.here} {s.here === 1 ? "item" : "items"}{s.here ? ` · ${s.checked} checked today` : ""}</div>
              </Link>
            </li>
          ))}
          {noBin > 0 && (
            <li>
              <Link to={{ search: `?bin=${NO_BIN}` }} className="block h-full rounded-lg border border-dashed p-3 hover:bg-muted" data-testid="bin-card-none">
                <div className="text-xl font-semibold">No bin</div>
                <div className="mt-1 text-sm">{noBin} {noBin === 1 ? "item" : "items"} to put away</div>
              </Link>
            </li>
          )}
        </ul>
      )}
    </>
  );
}

// ---------------------------------------------------------------- one bin

type AddKind = "prop" | "product";

function BinView({ data, code, reload }: { data: InventoryData; code: string; reload: () => Promise<void> }) {
  const isNoBin = code.toLowerCase() === NO_BIN;
  const bin: StorageBin | undefined = isNoBin ? undefined : findBin(data.bins, code);
  const binId = bin?.id ?? null;
  const entries = useMemo(() => allEntries(data.props, data.items, data.products, data.clients), [data]);
  const { here, gone } = useMemo(() => entriesInBin(entries, binId), [entries, binId]);
  const itemById = useMemo(() => new Map(data.items.map((i) => [i.id, i])), [data.items]);
  const activeClients = useMemo(() => data.clients.filter((c) => c.active), [data.clients]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [moveQuery, setMoveQuery] = useState("");
  const [showGone, setShowGone] = useState(false);

  // Quick add
  const [addKind, setAddKind] = useState<AddKind>("prop");
  const [name, setName] = useState("");
  const [client, setClient] = useState("");
  const [clientSlug, setClientSlug] = useState("");
  const [qty, setQty] = useState("1");
  const [condition, setCondition] = useState<"" | Condition>("");
  const [supplied, setSupplied] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replaceFor = useRef<InventoryEntry | null>(null);

  const photoKey = [...here, ...gone].map((e) => e.photo_path).filter(Boolean).join("|");
  useEffect(() => {
    const paths = photoKey ? photoKey.split("|") : [];
    if (!paths.length) return;
    let live = true;
    void signedPhotoUrls(paths).then((urls) => { if (live) setPhotos((p) => ({ ...p, ...urls })); });
    return () => { live = false; };
  }, [photoKey]);

  const run = async (fn: () => Promise<string>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    setNotice(null);
    let ok = true;
    try {
      setNotice(await fn());
    } catch (e) {
      setError(messageOf(e, "The change could not be saved."));
      ok = false;
    }
    await reload();
    setBusy(false);
    return ok;
  };

  if (!isNoBin && !bin) {
    return (
      <>
        <BackLink />
        <EmptyState title={`There is no bin labelled ${normalizeBinCode(code)}.`} description="Add it on the Bins list, then print its label." />
      </>
    );
  }

  const title = bin ? `${BIN_KIND_LABEL[bin.kind]} ${bin.code}` : "No bin";
  const checked = here.filter((e) => checkedToday(e)).length;

  /** Saves quantity, condition or photo of one item. */
  const saveDetails = (e: InventoryEntry, patch: { quantity?: number; condition?: Condition | null; photo_path?: string | null }) => {
    const quantity = patch.quantity ?? e.quantity;
    const cond = patch.condition !== undefined ? patch.condition : e.condition;
    const photoPath = patch.photo_path !== undefined ? patch.photo_path : e.photo_path;
    if (e.kind === "prop") return setPropInventory(e.id, quantity, cond, photoPath);
    const item = itemById.get(e.id);
    if (!item) throw new Error("That item is gone.");
    return saveProductItem(e.id, { client_product_id: item.client_product_id, bin_id: item.bin_id, quantity, condition: cond, received_on: item.received_on, notes: item.notes, photo_path: photoPath }).then(() => undefined);
  };

  const add = (ev: FormEvent) => {
    ev.preventDefault();
    let quantity: number;
    try {
      quantity = parseQuantity(qty);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Check the quantity.");
      return;
    }
    const itemName = name.trim();
    if (!itemName) {
      setError(addKind === "prop" ? "Type what the prop is." : "Type or pick the product.");
      return;
    }
    if (addKind === "product" && !clientSlug) {
      setError("Pick the client this product belongs to.");
      return;
    }
    const file = photo;
    void run(async () => {
      if (addKind === "prop") {
        const id = await createProp({
          p_name: itemName, p_store: null, p_price: null, p_return_status: null, p_client: client.trim() || null,
          p_bin_number: bin?.code ?? null, p_notes: null, p_at_studio: true, p_client_supplied: supplied,
        });
        const path = file ? await uploadPhoto("prop", id, file) : null;
        if (quantity !== 1 || condition || path) await setPropInventory(id, quantity, condition || null, path);
      } else {
        const product = await saveClientProduct(null, clientSlug, itemName);
        const args = { client_product_id: product.id, bin_id: binId, quantity, condition: condition || null, received_on: null, notes: null, photo_path: null };
        const item = await saveProductItem(null, args);
        if (file) {
          const path = await uploadPhoto("product", item.id, file);
          await saveProductItem(item.id, { ...args, received_on: item.received_on, photo_path: path });
        }
      }
      setName("");
      setQty("1");
      setCondition("");
      setPhoto(null);
      if (photoRef.current) photoRef.current.value = "";
      nameRef.current?.focus();
      return `Added ${itemName}${quantity !== 1 ? ` (${quantity})` : ""} to ${bin ? bin.code : "no bin"}.`;
    });
  };

  const onReplacePhoto = (file: File | undefined) => {
    const target = replaceFor.current;
    if (!file || !target) return;
    void run(async () => {
      const path = await uploadPhoto(target.kind, target.id, file);
      await saveDetails(target, { photo_path: path });
      return `Photo saved for ${target.name}.`;
    });
    if (replaceRef.current) replaceRef.current.value = "";
  };

  const moveCandidates = searchEntries(entries, data.bins, moveQuery).filter((e) => e.bin_id !== binId).slice(0, 15);
  const codeOf = new Map(data.bins.map((b) => [b.id, b.code]));
  const productNames = addKind === "product" && clientSlug ? productsForClient(data.products, clientSlug) : [];

  return (
    <>
      <BackLink />
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold" data-testid="bin-title">{title}</h1>
          {bin?.area && <p className="text-sm text-muted-foreground">{bin.area}</p>}
          <p className="text-sm text-muted-foreground" data-testid="bin-count">{here.length} {here.length === 1 ? "item" : "items"} here · {checked} checked today{gone.length ? ` · ${gone.length} gone` : ""}</p>
        </div>
        {bin && (
          <Button asChild variant="outline" size="sm">
            <Link to={{ search: `?labels=${encodeURIComponent(bin.code)}` }}><Printer className="mr-1 h-4 w-4" aria-hidden />Label</Link>
          </Button>
        )}
      </div>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <form aria-label={`Add to ${title}`} onSubmit={add} className="space-y-3 rounded-lg border p-3">
        <div className="flex gap-1" role="group" aria-label="What are you adding">
          {(["prop", "product"] as const).map((k) => (
            <Button key={k} type="button" variant={addKind === k ? "default" : "outline"} className="h-11 flex-1" aria-pressed={addKind === k} onClick={() => { setAddKind(k); setName(""); }}>
              {k === "prop" ? "Prop" : "Client product"}
            </Button>
          ))}
        </div>
        {addKind === "product" && (
          <SelectField label="Client" value={clientSlug} onChange={(e) => setClientSlug(e.target.value)} placeholder="Pick a client" options={activeClients.map((c) => ({ value: c.slug, label: c.name }))} className="[&_select]:h-11 [&_select]:text-base" />
        )}
        <TextField
          ref={nameRef}
          label={addKind === "prop" ? "What is it" : "Product"}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={addKind === "prop" ? "Brass lamp" : "Velvet blanket, queen"}
          list={addKind === "product" ? "bin-product-names" : undefined}
          autoComplete="off"
          inputClassName="h-11 text-base"
        />
        {addKind === "product" && (
          <datalist id="bin-product-names">
            {productNames.map((p) => <option key={p.id} value={p.name} />)}
          </datalist>
        )}
        {addKind === "prop" && (
          <TextField label="Client (optional)" value={client} onChange={(e) => setClient(e.target.value)} list="bin-client-names" autoComplete="off" inputClassName="h-11 text-base" />
        )}
        {addKind === "prop" && (
          <datalist id="bin-client-names">
            {activeClients.map((c) => <option key={c.slug} value={c.name} />)}
          </datalist>
        )}
        <div className="grid grid-cols-2 gap-2">
          <TextField label="How many" value={qty} onChange={(e) => setQty(e.target.value)} inputMode="numeric" pattern="[0-9]*" inputClassName="h-11 text-base" />
          <SelectField label="Condition" value={condition} onChange={(e) => setCondition(e.target.value as "" | Condition)} placeholder="Not noted" options={conditionOptions} className="[&_select]:h-11 [&_select]:text-base" />
        </div>
        {addKind === "prop" && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-5 w-5" checked={supplied} onChange={(e) => setSupplied(e.target.checked)} /> Client supplied
          </label>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm">
            <Camera className="h-4 w-4" aria-hidden />
            {photo ? "Photo ready" : "Take photo"}
            <input ref={photoRef} type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Photo of the item" onChange={(e) => setPhoto(e.target.files?.[0] ?? null)} />
          </label>
          <Button type="submit" className="h-11 flex-1" disabled={busy}>{busy ? "Saving..." : `Add to ${bin ? bin.code : "no bin"}`}</Button>
        </div>
      </form>

      <input ref={replaceRef} type="file" accept="image/*" capture="environment" className="sr-only" aria-hidden tabIndex={-1} onChange={(e) => onReplacePhoto(e.target.files?.[0])} />

      {here.length === 0 ? (
        <EmptyState title={isNoBin ? "Every item has a bin." : "Nothing in this bin yet."} description={isNoBin ? undefined : "Add what is inside above, or move items here from another bin below."} />
      ) : (
        <ul className="space-y-2" aria-label={`In ${title}`}>
          {here.map((e) => (
            <ItemCard
              key={`${e.kind}-${e.id}`}
              entry={e}
              photoUrl={e.photo_path ? photos[e.photo_path] : undefined}
              busy={busy}
              onPhoto={() => { replaceFor.current = e; replaceRef.current?.click(); }}
              onQuantity={(n) => void run(async () => { await saveDetails(e, { quantity: n }); return `${e.name}: ${n}.`; })}
              onCondition={(c) => void run(async () => { await saveDetails(e, { condition: c }); return `${e.name}: ${c ?? "condition cleared"}.`; })}
              onHere={() => void run(async () => { await markItem(e.kind, e.id, "here"); return `${e.name} checked.`; })}
              onGone={(o) => void run(async () => { await markItem(e.kind, e.id, o); return `${e.name}: ${o}.`; })}
            />
          ))}
        </ul>
      )}

      {gone.length > 0 && (
        <section className="space-y-1">
          <Button type="button" variant="link" className="h-auto p-0" onClick={() => setShowGone((v) => !v)}>{showGone ? "Hide" : "Show"} gone ({gone.length})</Button>
          {showGone && (
            <ul className="divide-y rounded-lg border" aria-label="Gone">
              {gone.map((e) => (
                <li key={`${e.kind}-${e.id}`} className="flex items-center justify-between gap-2 p-3 text-sm">
                  <span><span className="font-medium">{e.name}</span> <span className="text-muted-foreground">· {e.outcome}</span></span>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => { await markItem(e.kind, e.id, "here"); return `${e.name} is back in ${title}.`; })}>Undo</Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="space-y-2 rounded-lg border p-3" aria-label="Move items here">
        <TextField label={`Move an item into ${bin ? bin.code : "no bin"}`} value={moveQuery} onChange={(e) => setMoveQuery(e.target.value)} placeholder="Search name, client or bin" type="search" inputClassName="h-11 text-base" />
        {moveQuery.trim() && (
          moveCandidates.length === 0 ? <p className="text-sm text-muted-foreground">No other items match.</p> : (
            <ul className="divide-y">
              {moveCandidates.map((e) => (
                <li key={`${e.kind}-${e.id}`} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span><span className="font-medium">{e.name}</span> <span className="text-muted-foreground">· {e.bin_id ? codeOf.get(e.bin_id) : "no bin"}</span></span>
                  <Button type="button" size="sm" disabled={busy} onClick={() => void run(async () => { await moveItem(e.kind, e.id, binId); setMoveQuery(""); return `Moved ${e.name} to ${bin ? bin.code : "no bin"}.`; })}>Move here</Button>
                </li>
              ))}
            </ul>
          )
        )}
      </section>

      {bin && <BinDetails bin={bin} busy={busy} onSave={(a) => void run(async () => { const b = await saveBin(bin.id, a); return `Saved ${b.code}.`; })} />}
    </>
  );
}

function BackLink() {
  return (
    <Link to={{ search: "" }} className="inline-flex items-center text-sm underline">
      <ChevronLeft className="h-4 w-4" aria-hidden />All bins
    </Link>
  );
}

function ItemCard({ entry: e, photoUrl, busy, onPhoto, onQuantity, onCondition, onHere, onGone }: {
  entry: InventoryEntry;
  photoUrl?: string;
  busy: boolean;
  onPhoto: () => void;
  onQuantity: (n: number) => void;
  onCondition: (c: Condition | null) => void;
  onHere: () => void;
  onGone: (outcome: string) => void;
}) {
  const done = checkedToday(e);
  const outcomes = e.kind === "prop" ? PROP_OUTCOMES : PRODUCT_OUTCOMES;
  return (
    <li className="space-y-2 rounded-lg border p-3" data-testid={`item-${e.kind}-${e.id}`}>
      <div className="flex gap-3">
        <button type="button" onClick={onPhoto} disabled={busy} className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted" aria-label={photoUrl ? `Replace photo of ${e.name}` : `Add photo of ${e.name}`}>
          {photoUrl ? <img src={photoUrl} alt="" className="h-full w-full object-cover" /> : <Camera className="h-5 w-5 text-muted-foreground" aria-hidden />}
        </button>
        <div className="min-w-0 flex-1">
          <div className="font-medium">{e.name}</div>
          <div className="text-xs text-muted-foreground">
            {e.kind === "prop" ? "Prop" : "Client product"}{e.client ? ` · ${e.client}` : ""}{e.kind === "prop" && e.client_supplied ? " · client supplied" : ""}
          </div>
          {done && <div className="text-xs text-emerald-700"><Check className="mr-0.5 inline h-3 w-3" aria-hidden />Checked today</div>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-md border" role="group" aria-label={`How many ${e.name}`}>
          <Button type="button" variant="ghost" className="h-10 w-10 p-0" aria-label={`One fewer ${e.name}`} disabled={busy || e.quantity <= 0} onClick={() => onQuantity(e.quantity - 1)}><Minus className="h-4 w-4" aria-hidden /></Button>
          <span className="w-8 text-center text-sm tabular-nums" data-testid={`qty-${e.id}`}>{e.quantity}</span>
          <Button type="button" variant="ghost" className="h-10 w-10 p-0" aria-label={`One more ${e.name}`} disabled={busy} onClick={() => onQuantity(e.quantity + 1)}><Plus className="h-4 w-4" aria-hidden /></Button>
        </div>
        <SelectField label={`${e.name} condition`} hideLabel value={e.condition ?? ""} disabled={busy} onChange={(ev) => onCondition((ev.target.value || null) as Condition | null)} placeholder="Condition" options={conditionOptions} className="w-28 [&_select]:h-10" />
        <Button type="button" variant={done ? "secondary" : "default"} className="h-10" disabled={busy} onClick={onHere}>{done ? "Checked" : "Here"}</Button>
        <SelectField label={`${e.name} gone`} hideLabel value="" disabled={busy} onChange={(ev) => { if (ev.target.value) onGone(ev.target.value); }} placeholder="Gone..." options={outcomes.map((o) => ({ value: o, label: o }))} className="w-32 [&_select]:h-10" />
      </div>
    </li>
  );
}

function BinDetails({ bin, busy, onSave }: { bin: StorageBin; busy: boolean; onSave: (a: { code: string; kind: BinKind; area: string | null; notes: string | null; active: boolean }) => void }) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(bin.code);
  const [kind, setKind] = useState<BinKind>(bin.kind);
  const [area, setArea] = useState(bin.area ?? "");
  const [notes, setNotes] = useState(bin.notes ?? "");
  const [active, setActive] = useState(bin.active);
  if (!open) return <Button type="button" variant="link" className="h-auto p-0" onClick={() => setOpen(true)}>Edit bin details</Button>;
  return (
    <form aria-label="Bin details" className="grid gap-2 rounded-lg border p-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); onSave({ code, kind, area: area.trim() || null, notes: notes.trim() || null, active }); }}>
      <TextField label="Label" value={code} onChange={(e) => setCode(e.target.value)} />
      <SelectField label="Type" value={kind} onChange={(e) => setKind(e.target.value as BinKind)} options={BIN_KINDS.map((k) => ({ value: k, label: BIN_KIND_LABEL[k] }))} />
      <TextField label="Where" value={area} onChange={(e) => setArea(e.target.value)} />
      <TextField label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!active} onChange={(e) => setActive(!e.target.checked)} /> Retired (no longer in use)</label>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={busy}>Save</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(false)}>Close</Button>
      </div>
    </form>
  );
}
