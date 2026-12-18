// The pre-pro intake form (US-056), defined in one place. Chloe's and Ricky's final question lists
// (due 2026-12-18) drop in here: add, remove, reorder or re-word a field, flip `required`, change a
// select's options. No other file needs a change, and no migration: answers are stored under each
// field's `key` in one JSON column, so an old answer is kept even if its field is later removed.
//
// Starting set: the questions Chloe and Ricky named on the 2026-12-17 production call (see the
// report in workspace/reports/production-process-call-2026-12-17).
//
// A field can `prefill` the shoot's call sheet or checklists once the form is filled. Prefill only
// ever fills what is empty. It never replaces what a person already wrote:
//   general_notes     a labelled line in the call sheet's general notes
//   location_address  the call sheet's address box
//   props             one prop per line, added to the call sheet's prop checklist
//   shots             one shot per line, added to the call sheet's shot list (only when it has none)

export type IntakeFieldType = "text" | "longtext" | "number" | "select" | "links";

export type PrefillTarget = "general_notes" | "location_address" | "props" | "shots";

export interface IntakeField {
  /** Stored answer key. Never rename one that has answers. */
  key: string;
  label: string;
  type: IntakeFieldType;
  /** Missing required fields show red on the shoot. */
  required?: boolean;
  options?: string[];
  help?: string;
  prefill?: PrefillTarget;
}

export interface IntakeSection {
  id: string;
  title: string;
  /** Who asks these questions, shown in the meeting view. */
  asker: string;
  fields: IntakeField[];
}

export const INTAKE_FORM: IntakeSection[] = [
  {
    id: "chloe",
    title: "Production (Chloe)",
    asker: "Chloe",
    fields: [
      { key: "location_type", label: "Location type", type: "select", required: true, options: ["House or apartment", "Studio", "Outdoor", "Store or office", "Other"] },
      { key: "location_must_haves", label: "Location must-haves", type: "longtext", help: "A kitchen island, a big bedroom, a warm eclectic feel. Leave blank if the nicest and cheapest is fine." },
      { key: "location_address", label: "Location (address or listing link, if already chosen)", type: "text", prefill: "location_address" },
      { key: "talent_spec", label: "Talent: who we need", type: "longtext", required: true, help: "Gender, age range, how many people." },
      { key: "talent_skills", label: "Talent skills", type: "text", help: "For example cooking, yoga, guitar." },
      { key: "talent_pets", label: "Pets needed", type: "select", options: ["No pets", "Dog", "Cat", "Other pet"] },
      { key: "hours_needed", label: "Hours needed on set", type: "text", required: true, prefill: "general_notes" },
      { key: "props", label: "Props (one per line)", type: "longtext", prefill: "props" },
      { key: "wardrobe", label: "Wardrobe", type: "longtext", prefill: "general_notes" },
      { key: "special_requests", label: "Special requests", type: "longtext", prefill: "general_notes" },
      { key: "product", label: "Product needed", type: "text", required: true },
      { key: "product_quantity", label: "Product quantity", type: "number", required: true },
    ],
  },
  {
    id: "ricky",
    title: "Camera and look (Ricky)",
    asker: "Ricky",
    fields: [
      { key: "vibe", label: "Vibe", type: "longtext", required: true },
      { key: "mood", label: "Mood", type: "text", required: true },
      { key: "references", label: "References (links, one per line)", type: "links", help: "Ads, films or photos that show the look. Paste links." },
      { key: "shot_list", label: "Shot list (one shot per line)", type: "longtext", prefill: "shots" },
      { key: "deliverables", label: "Deliverables", type: "longtext", required: true },
      { key: "aspect_ratios", label: "Aspect ratios", type: "text", required: true, help: "For example 9:16, 4:5, 1:1." },
      { key: "schedule_constraints", label: "Schedule constraints", type: "longtext", prefill: "general_notes" },
    ],
  },
];

export const ALL_INTAKE_FIELDS: IntakeField[] = INTAKE_FORM.flatMap((s) => s.fields);
