// Printable bin labels (US-026): the bin's label in large type, where it is, and a QR code that
// opens the bin's page (/production/bins?bin=CODE). Printing shows only the labels.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import QRCode from "qrcode";
import { ChevronLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/page-kit";
import { BIN_KIND_LABEL, binUrl, sortBins, type StorageBin } from "./inventoryModel";

const PRINT_CSS = `
@media print {
  body * { visibility: hidden !important; }
  .bin-labels, .bin-labels * { visibility: visible !important; }
  .bin-labels { position: absolute; left: 0; top: 0; width: 100%; }
  .bin-label { break-inside: avoid; page-break-inside: avoid; }
}`;

export default function BinLabels({ bins }: { bins: StorageBin[] }) {
  const [svgs, setSvgs] = useState<Record<string, string>>({});
  const sorted = sortBins(bins);
  const key = sorted.map((b) => b.code).join("|");

  useEffect(() => {
    let live = true;
    const origin = window.location.origin;
    const codes = key ? key.split("|") : [];
    void Promise.all(codes.map(async (code) => [code, await QRCode.toString(binUrl(origin, code), { type: "svg", margin: 1, errorCorrectionLevel: "M" })] as const)).then((pairs) => {
      if (live) setSvgs(Object.fromEntries(pairs));
    });
    return () => { live = false; };
  }, [key]);

  return (
    <>
      <style>{PRINT_CSS}</style>
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Link to={{ search: "" }} className="inline-flex items-center text-sm underline"><ChevronLeft className="h-4 w-4" aria-hidden />All bins</Link>
        <Button type="button" onClick={() => window.print()} disabled={!sorted.length}><Printer className="mr-1 h-4 w-4" aria-hidden />Print</Button>
      </div>
      {sorted.length === 0 ? (
        <EmptyState title="No bins to print." />
      ) : (
        <div className="bin-labels grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="bin-labels">
          {sorted.map((b) => (
            <div key={b.id} className="bin-label flex flex-col items-center rounded-lg border-2 border-black p-3 text-center text-black" data-testid={`bin-label-${b.code}`}>
              <div className="text-4xl font-bold tracking-wide">{b.code}</div>
              <div className="text-xs">{BIN_KIND_LABEL[b.kind]}{b.area ? ` · ${b.area}` : ""}</div>
              {svgs[b.code] ? (
                <div className="mt-2 w-32 [&_svg]:h-auto [&_svg]:w-full" role="img" aria-label={`QR code for ${b.code}`} dangerouslySetInnerHTML={{ __html: svgs[b.code] }} />
              ) : (
                <div className="mt-2 h-32 w-32" aria-hidden />
              )}
              <div className="mt-1 text-[10px]">Scan to open in Verdanote</div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
