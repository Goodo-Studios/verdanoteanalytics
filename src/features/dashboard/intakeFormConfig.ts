// The pre-pro intake form (US-056), defined in one place. Chloe's and Ricky's question lists live
// here: add, remove, reorder or re-word a field, flip `required`, change a select's options. No other
// file needs a change, and no migration: answers are stored under each field's `key` in one JSON
// column, so an old answer is kept even if its field is later removed. Never rename a key that has
// answers; add a new field instead.
//
// Source: the 2026-12-17 production call (workspace/reports/production-process-call-2026-12-17).
// Each list follows the order its owner asked for things on the call: what they need from the
// strategists at the pre-pro meeting, so strategists can come prepared and the meeting is about the
// nuance. Both lists are DRAFTS (`draft: true`) until Chloe and Ricky confirm or edit them. Drop the
// flag from a section once its owner has signed off; the page shows a "Draft" marker while it is set.
// A plain-text copy of both lists is in workspace/reports/production-process-call-2026-12-17/
// pre-pro-question-lists.md.
//
// A field can `prefill` the shoot's call sheet or checklists once the form is filled. Prefill only
// ever fills what is empty. It never replaces what a person already wrote:
//   general_notes     a labelled line in the call sheet's general notes
//   location_address  the call sheet's address box
//   props             one prop per line, added to the call sheet's prop checklist
//   shots             one shot per line, added to the call sheet's shot list (only when it has none)
//
// Tests build one answer per required field and look a required select up by its label as a
// pattern, so keep a required select's label free of brackets and question marks.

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
  /** One short plain line under the question. */
  help?: string;
  prefill?: PrefillTarget;
}

export interface IntakeSection {
  id: string;
  title: string;
  /** Who asks these questions, shown in the meeting view. */
  asker: string;
  /** True until the owner of the list has confirmed or edited it. */
  draft?: boolean;
  fields: IntakeField[];
}

export const INTAKE_FORM: IntakeSection[] = [
  {
    id: "chloe",
    title: "Production (Chloe)",
    asker: "Chloe",
    draft: true,
    fields: [
      // Location first: she searches Airbnb for it, and a specific need makes that slow.
      { key: "location_type", label: "Location type", type: "select", required: true, options: ["House or apartment", "Studio", "Outdoor", "Store or office", "Other"], help: "Pick the closest. Chloe starts the location search from this." },
      { key: "location_must_haves", label: "Location must-haves", type: "longtext", help: "Only what we truly need, like a kitchen island, a grill or a nice bathroom. Leave blank if the nicest, cheapest option is fine." },
      { key: "location_address", label: "Location (address or listing link, if already chosen)", type: "text", prefill: "location_address", help: "Leave blank if Chloe is still looking." },

      // Talent: she filters the actor list by these, then emails a handful.
      { key: "talent_gender", label: "Talent gender", type: "select", required: true, options: ["Any", "Female", "Male", "Mix of both"], help: "Chloe filters the actor list by this first." },
      { key: "talent_age", label: "Talent age range", type: "text", required: true, help: "For example 25 to 35." },
      { key: "talent_count", label: "How many talent", type: "number", required: true, help: "Count each person who is on camera." },
      { key: "talent_skills", label: "Talent skills", type: "text", help: "Anything they must be able to do, like cooking, yoga or guitar." },
      { key: "talent_pets", label: "Pets needed", type: "select", options: ["No pets", "Dog", "Cat", "Other pet"], help: "Pick one if the talent has to bring a pet." },
      { key: "talent_spec", label: "Talent: anything else about who we need", type: "longtext", help: "Look, style or any detail the filters above miss." },
      { key: "talent_block", label: "Talent block: who is needed when", type: "longtext", help: "If talent are needed for only part of the day, say which hours or which assets." },

      // Time: the hours needed to film.
      { key: "hours_needed", label: "Hours needed on set", type: "text", required: true, prefill: "general_notes", help: "Total filming time the brief needs, so Chloe can block the day." },

      // Props, then special requests, as she listed them on the call.
      { key: "props", label: "Props (one per line)", type: "longtext", prefill: "props", help: "Everything the brief says we need on set, one per line." },
      { key: "props_hard_to_find", label: "Props that are hard to find", type: "longtext", help: "Chloe orders these first so they have time to ship." },
      { key: "special_requests", label: "Special requests", type: "longtext", prefill: "general_notes", help: "Anything the client or strategist asked for that is not covered above." },

      // After the meeting she writes the wardrobe list and sends talent their call sheet.
      { key: "wardrobe", label: "Wardrobe", type: "longtext", prefill: "general_notes", help: "The wardrobe list from the brief. Chloe adds anything the brief missed." },
      { key: "wardrobe_provided_by", label: "Wardrobe comes from", type: "select", options: ["Talent bring their own", "Studio provides", "A mix", "Not decided"], help: "Chloe asks talent first, then buys or pulls from the studio for the rest." },

      // Product has been a hang up before: she needs it named, counted and on its way.
      { key: "product", label: "Product needed", type: "text", required: true, help: "The product on camera, with the version or flavor if there is one." },
      { key: "product_quantity", label: "Product quantity", type: "number", required: true, help: "How many units to have on set." },
      { key: "product_arrival", label: "Product status", type: "select", options: ["Already at the studio", "Client is sending it", "We buy it", "Not decided"], help: "Chloe chases tracking once the client sends it." },

      // The date goes on the calendar as a tentative hold until the client approves the briefs.
      { key: "tentative_date", label: "Tentative shoot date", type: "text", required: true, help: "A date or a few options. It is only a hold until the client approves the briefs." },
    ],
  },
  {
    id: "ricky",
    title: "Camera and look (Ricky)",
    asker: "Ricky",
    draft: true,
    fields: [
      // The look first: it decides what he needs for the shot list.
      { key: "vibe", label: "Vibe", type: "longtext", required: true, help: "In a sentence or two, what should the video feel like?" },
      { key: "visuals", label: "Visuals", type: "longtext", required: true, help: "What we see on screen: colors, settings, how busy or clean it is." },
      { key: "mood", label: "Mood", type: "text", required: true, help: "A few words, like warm, bright, calm or funny." },

      // Shots and references.
      { key: "shot_list", label: "Shot list (one shot per line)", type: "longtext", prefill: "shots", help: "The shots we need, one per line. Leave blank if there is no shot list yet." },
      { key: "references_status", label: "References", type: "select", options: ["We have references", "Ricky to find some", "None needed"], help: "Tell Ricky whether to go find references himself." },
      { key: "references", label: "Reference links (one per line)", type: "links", help: "Ads, films or photos that show the look. Paste links." },

      // Location: he scouts and plans the light from it.
      { key: "location_look", label: "Location: what the camera needs", type: "longtext", help: "So Ricky can scout and plan: light, space, which rooms, and anything the shots depend on." },

      // What goes out the door.
      { key: "deliverables", label: "Deliverables", type: "longtext", required: true, help: "What we hand over, like three 30 second videos and six cutdowns." },
      { key: "aspect_ratios", label: "Aspect ratios", type: "text", required: true, help: "For example 9:16, 4:5, 1:1." },

      // Schedule, then what he has to line up.
      { key: "schedule_constraints", label: "Schedule constraints", type: "longtext", prefill: "general_notes", help: "Anything that fixes the day: sunset, a location window, talent hours or a deadline." },
      { key: "gear_requests", label: "Gear asks", type: "longtext", help: "Anything beyond the usual kit: rentals, rigging, sound or monitoring." },
      { key: "crew_requests", label: "Crew asks", type: "longtext", help: "Extra people Ricky needs for the day. He tells Chloe if there is a rental or crew cost." },

      // Ricky's ask from the call: someone to check shots on the day.
      { key: "strategist_on_day", label: "Strategist on the day", type: "select", options: ["On call all day", "On call at set times", "No one"], help: "Someone who can answer questions on set. The shot check button on the call sheet sends them to Slack." },
    ],
  },
];

export const ALL_INTAKE_FIELDS: IntakeField[] = INTAKE_FORM.flatMap((s) => s.fields);
