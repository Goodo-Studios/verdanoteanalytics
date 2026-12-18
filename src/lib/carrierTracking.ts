// Carrier detection for tracking numbers (US-021). Clients ship with every carrier and usually only
// the number is known, and Ellie's tracking cells mix bare numbers, full carrier links and labelled
// text ("USPS 9434...", "<name> - TBA...", "CR..., Cirro", two numbers in one cell). So: pull the
// number(s) out first, then work out the carrier from the format, then link to that carrier's
// public tracking page. Anything we cannot place links to a universal lookup that detects the
// carrier itself. Notes like "N/A" or "Delivered" are not tracking. Opening a link only reads.
// Formats: companies/goodo-studios/projects/verdanote-production-buildout/shipment-tracking-options.md

export const KNOWN_CARRIERS = ["UPS", "USPS", "FedEx", "DHL", "OnTrac", "Amazon", "SPX", "CIRRO", "Canada Post"] as const;
export type KnownCarrier = (typeof KNOWN_CARRIERS)[number];

/** In order: specific prefixes first; a 20/22-digit number starting 92 to 95 is USPS before FedEx. */
const PATTERNS: [KnownCarrier, RegExp][] = [
  ["UPS", /^1Z[0-9A-Z]{16}$/],
  ["Amazon", /^TBA\d{12}$/],
  ["OnTrac", /^1LS[0-9A-Z]{12,}$/],
  ["OnTrac", /^[CD]\d{14}$/],
  ["SPX", /^SPX[A-Z]{3}\d{12}$/],
  ["CIRRO", /^CR\d{12}$/],
  ["USPS", /^(9[2-5])\d{18,24}$/],
  ["USPS", /^420\d{5}(\d{4})?9[2-5]\d{18,24}$/],
  ["USPS", /^[A-Z]{2}\d{9}US$/],
  ["Canada Post", /^\d{16}$/],
  ["Canada Post", /^[A-Z]{2}\d{9}CA$/],
  ["DHL", /^\d{10}$/],
  ["DHL", /^(JJD|JVGL)\d{9,20}$/],
  ["FedEx", /^(\d{12}|\d{15}|\d{20}|\d{22})$/],
];

const URLS: Partial<Record<KnownCarrier, (n: string) => string>> = {
  UPS: (n) => `https://www.ups.com/track?loc=en_US&requester=ST&tracknum=${n}`,
  USPS: (n) => `https://tools.usps.com/go/TrackConfirmAction?tLabels=${n}`,
  FedEx: (n) => `https://www.fedex.com/fedextrack/?trknbr=${n}`,
  DHL: (n) => `https://www.dhl.com/us-en/home/tracking/tracking-express.html?submit=1&tracking-id=${n}`,
  OnTrac: (n) => `https://www.ontrac.com/tracking/?number=${n}`,
  Amazon: (n) => `https://track.amazon.com/tracking/${n}`,
  "Canada Post": (n) => `https://www.canadapost-postescanada.ca/track-reperage/en#/details/${n}`,
};

/** A universal lookup that detects the carrier itself, for formats (and carriers) we cannot link directly. */
export const universalTrackingUrl = (n: string) => `https://t.17track.net/en#nums=${encodeURIComponent(n)}`;

export interface TrackingLink {
  number: string;
  /** The carrier named or detected; null when unknown (the link is the universal lookup). */
  carrier: KnownCarrier | null;
  url: string;
}

/** A carrier name as typed ("Fed-Ex", "ups", "LaserShip", "Cirro") to a known carrier, or null. */
export function knownCarrier(name: string | null | undefined): KnownCarrier | null {
  if (!name) return null;
  const k = name.toLowerCase().replace(/[^a-z]/g, "");
  const alias: Record<string, KnownCarrier> = { lasership: "OnTrac", amazonlogistics: "Amazon", amzl: "Amazon", canadapost: "Canada Post", postescanada: "Canada Post", dhlexpress: "DHL" };
  return KNOWN_CARRIERS.find((c) => c.toLowerCase().replace(/[^a-z]/g, "") === k) ?? alias[k] ?? null;
}

const clean = (raw: string) => raw.replace(/[\s-]/g, "").toUpperCase();

/** Looks like a tracking number: 8 to 40 letters and digits with at least 6 digits. */
export function looksLikeTrackingNumber(raw: string): boolean {
  const n = clean(raw);
  return /^[0-9A-Z]{8,40}$/.test(n) && (n.match(/\d/g)?.length ?? 0) >= 6;
}

/** The carrier a tracking number's format belongs to, or null. */
export function detectCarrier(raw: string | null | undefined): KnownCarrier | null {
  if (!raw) return null;
  const n = clean(raw);
  for (const [carrier, re] of PATTERNS) if (re.test(n)) return carrier;
  return null;
}

/** The link for one number: the carrier given (when known), else detected, else the universal lookup. */
export function trackingLink(number: string | null | undefined, carrier?: string | null): TrackingLink | null {
  if (!number || !looksLikeTrackingNumber(number)) return null;
  const n = clean(number);
  const c = knownCarrier(carrier) ?? detectCarrier(n);
  const build = c ? URLS[c] : undefined;
  return { number: n, carrier: c, url: build ? build(encodeURIComponent(n)) : universalTrackingUrl(n) };
}

/**
 * Like trackingLink, but never leaves a typed number as plain text: a number whose format we do not
 * recognise (or a short one) still gets the free universal lookup page. Blank text and text with no
 * digit at all ("N/A", "Delivered") or under 4 characters give null.
 */
export function lookupLink(number: string | null | undefined, carrier?: string | null): TrackingLink | null {
  const direct = trackingLink(number, carrier);
  if (direct) return direct;
  const n = (number ?? "").trim();
  if (n.length < 4 || !/\d/.test(n)) return null;
  return { number: n, carrier: knownCarrier(carrier), url: universalTrackingUrl(n) };
}

const URL_KEYS = ["qtc_tLabels1", "tLabels", "trknbr", "tracknum", "tracknumbers", "tracking-id", "trackingNumber", "number", "nums", "id"];

function fromUrl(text: string): TrackingLink[] {
  let u: URL;
  try {
    u = new URL(text);
  } catch {
    return [];
  }
  const host = u.hostname.toLowerCase();
  const hostCarrier: KnownCarrier | null =
    host.includes("usps") ? "USPS" : host.includes("fedex") ? "FedEx" : host.includes("ups.com") ? "UPS" : host.includes("dhl") ? "DHL"
      : host.includes("ontrac") || host.includes("lasership") ? "OnTrac" : host.includes("amazon") ? "Amazon" : host.includes("canadapost") ? "Canada Post" : null;
  const found: string[] = [];
  for (const key of URL_KEYS) for (const v of u.searchParams.getAll(key)) found.push(...v.split(/[,\s]+/));
  // Path or hash forms: /tracking/<n>, #/details/<n>
  for (const part of `${u.pathname}/${u.hash}`.split(/[/#=&?]+/)) found.push(part);
  const nums = [...new Set(found.map(clean).filter(looksLikeTrackingNumber))];
  if (nums.length) return nums.map((n) => trackingLink(n, detectCarrier(n) ? null : hostCarrier)!).filter(Boolean);
  // A carrier link we cannot read a number from is still a working link.
  return [{ number: text, carrier: hostCarrier, url: text }];
}

/**
 * Every tracking number in a cell, with its carrier and link. Accepts a bare number, a carrier
 * URL, a labelled string ("USPS 9434 ...", "<name> - TBA...", "CR..., Cirro") or several of these
 * separated by commas, semicolons or new lines. Free text with no number ("N/A", "Delivered",
 * "Already has product") gives nothing.
 */
export function extractTracking(text: string | null | undefined, carrierHint?: string | null): TrackingLink[] {
  const out: TrackingLink[] = [];
  const seen = new Set<string>();
  const add = (l: TrackingLink | null) => { if (l && !seen.has(l.number)) { seen.add(l.number); out.push(l); } };
  for (const urlMatch of (text ?? "").match(/https?:\/\/\S+/gi) ?? []) fromUrl(urlMatch.replace(/[),.;]+$/, "")).forEach(add);
  const rest = (text ?? "").replace(/https?:\/\/\S+/gi, " ");
  for (const part of rest.split(/[,;\n]+/)) {
    // Digit groups split by spaces or dashes are one number ("9400 1000 0000 ...").
    const joined = part.replace(/(\d)[\s-]+(?=\d)/g, "$1");
    const words = joined.split(/[\s:()]+|\s-\s/).filter(Boolean);
    const named = words.map(knownCarrier).find((c) => c) ?? knownCarrier(carrierHint) ?? null;
    for (const w of words) {
      if (!looksLikeTrackingNumber(w)) continue;
      add(trackingLink(w, detectCarrier(w) ? null : named));
    }
  }
  return out;
}

/** The label a link shows: the carrier's name, or "Track" when the universal lookup decides. */
export function trackingLabel(l: TrackingLink): string {
  return l.carrier ?? "Track";
}
