/**
 * Carrier detection (US-021): pull the number out of whatever was pasted, work out the carrier
 * from its format and link to that carrier's page, or to a universal lookup. The formats are the
 * ones in Ellie's sheet (shipment-tracking-options.md); every number here is made up.
 */
import { describe, expect, it } from "vitest";
import { detectCarrier, extractTracking, knownCarrier, lookupLink, trackingLink, universalTrackingUrl } from "@/lib/carrierTracking";

const UPS = "1Z999AA10123456784";
const USPS = "9400111899223344556677";
const USPS_93 = "9300120111410471234567";
const AMAZON = "TBA312345678901";
const FEDEX = "875712345678";
const LASERSHIP = "1LSCXYZ0012345678";
const ONTRAC = "C10999123456789";
const SPX = "SPXOCA123456789012";
const CIRRO = "CR012345678901";
const DHL = "1234567890";

describe("detectCarrier", () => {
  it("knows each carrier in the sheet by its format", () => {
    expect(detectCarrier(UPS)).toBe("UPS");
    expect(detectCarrier(USPS)).toBe("USPS");
    expect(detectCarrier(USPS_93)).toBe("USPS");
    expect(detectCarrier(AMAZON)).toBe("Amazon");
    expect(detectCarrier(FEDEX)).toBe("FedEx");
    expect(detectCarrier(LASERSHIP)).toBe("OnTrac");
    expect(detectCarrier(ONTRAC)).toBe("OnTrac");
    expect(detectCarrier(SPX)).toBe("SPX");
    expect(detectCarrier(CIRRO)).toBe("CIRRO");
    expect(detectCarrier(DHL)).toBe("DHL");
    expect(detectCarrier("EA123456789US")).toBe("USPS");
    expect(detectCarrier("ZZ12345678")).toBeNull();
  });

  it("sends a 22-digit number starting 92 to 95 to USPS, and 96 to FedEx", () => {
    expect(detectCarrier("9261290100130412345678")).toBe("USPS");
    expect(detectCarrier("9611019012345678901234")).toBe("FedEx");
  });

  it("reads carrier names as typed", () => {
    expect(knownCarrier("Fed-Ex")).toBe("FedEx");
    expect(knownCarrier("Cirro")).toBe("CIRRO");
    expect(knownCarrier("LaserShip")).toBe("OnTrac");
    expect(knownCarrier("Jessica")).toBeNull();
  });
});

describe("extractTracking", () => {
  it("links a bare number to its carrier's page", () => {
    expect(extractTracking(UPS)).toEqual([{ number: UPS, carrier: "UPS", url: `https://www.ups.com/track?loc=en_US&requester=ST&tracknum=${UPS}` }]);
    expect(extractTracking(AMAZON)[0].url).toBe(`https://track.amazon.com/tracking/${AMAZON}`);
    expect(extractTracking(FEDEX)[0].url).toBe(`https://www.fedex.com/fedextrack/?trknbr=${FEDEX}`);
  });

  it("pulls the number out of labelled text", () => {
    expect(extractTracking(`USPS ${USPS}`).map((l) => [l.carrier, l.number])).toEqual([["USPS", USPS]]);
    expect(extractTracking(`USPS 9400 1118 9922 3344 5566 77`).map((l) => l.number)).toEqual([USPS]);
    expect(extractTracking(`Jessica - ${AMAZON}`).map((l) => [l.carrier, l.number])).toEqual([["Amazon", AMAZON]]);
    expect(extractTracking(`${CIRRO}, Cirro`).map((l) => [l.carrier, l.number])).toEqual([["CIRRO", CIRRO]]);
    expect(extractTracking(`FedEx ${FEDEX}`)[0].carrier).toBe("FedEx");
  });

  it("pulls numbers out of carrier links, including two in one link", () => {
    expect(extractTracking(`https://tools.usps.com/go/TrackConfirmAction?qtc_tLabels1=${USPS}`).map((l) => [l.carrier, l.number])).toEqual([["USPS", USPS]]);
    expect(extractTracking(`https://www.fedex.com/fedextrack/?trknbr=${FEDEX},875712345679`).map((l) => l.number)).toEqual([FEDEX, "875712345679"]);
    const cp = extractTracking("https://www.canadapost-postescanada.ca/track-reperage/en#/details/7023210012345678");
    expect(cp.map((l) => [l.carrier, l.number])).toEqual([["Canada Post", "7023210012345678"]]);
  });

  it("finds two numbers in one cell", () => {
    expect(extractTracking(`${UPS}, ${AMAZON}`).map((l) => l.carrier)).toEqual(["UPS", "Amazon"]);
  });

  it("sends carriers with no page of their own, and unknown formats, to the universal lookup", () => {
    expect(extractTracking(SPX)[0]).toEqual({ number: SPX, carrier: "SPX", url: universalTrackingUrl(SPX) });
    expect(extractTracking("XY99887766554433")[0]).toEqual({ number: "XY99887766554433", carrier: null, url: universalTrackingUrl("XY99887766554433") });
  });

  it("treats notes as notes, not tracking", () => {
    for (const note of ["N/A", "n/a", "N/A, Delivered", "Already has product", "", null, "12/10/2026"]) expect(extractTracking(note)).toEqual([]);
  });

  it("uses a carrier set by hand over the detected one", () => {
    expect(trackingLink(FEDEX, "DHL")?.carrier).toBe("DHL");
    expect(trackingLink(FEDEX, "Other")?.carrier).toBe("FedEx");
    expect(trackingLink("12", null)).toBeNull();
  });
});

describe("lookupLink (a typed number is never plain text)", () => {
  it("links a recognised number straight to its carrier", () => {
    expect(lookupLink(UPS)?.carrier).toBe("UPS");
    expect(lookupLink(UPS)?.url).toMatch(/^https:\/\/www\.ups\.com\/track/);
  });

  it("sends an unrecognised or short number to the free universal lookup", () => {
    expect(lookupLink("ZZ99887766554433")?.url).toBe(universalTrackingUrl("ZZ99887766554433"));
    expect(lookupLink(" 12345 ")?.url).toBe(universalTrackingUrl("12345"));
    expect(lookupLink("12345", "FedEx")?.carrier).toBe("FedEx");
  });

  it("gives nothing for blank text or text with no digit", () => {
    expect(lookupLink(null)).toBeNull();
    expect(lookupLink("   ")).toBeNull();
    expect(lookupLink("1")).toBeNull();
    expect(lookupLink("N/A")).toBeNull();
    expect(lookupLink("Delivered")).toBeNull();
  });
});
