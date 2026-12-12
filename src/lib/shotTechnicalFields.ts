export const SHOT_LENS_MAX_LENGTH = 40;

export const SHOT_SUPPORT_OPTIONS = [
  { value: "sticks", label: "Sticks" },
  { value: "gimbal", label: "Gimbal" },
  { value: "dolly", label: "Dolly" },
  { value: "handheld", label: "Handheld" },
  { value: "slider", label: "Slider" },
];

export const CAMERA_MOTION_OPTIONS = [
  { value: "static", label: "Static" },
  { value: "push in", label: "Push in" },
  { value: "pull out", label: "Pull out" },
  { value: "pan", label: "Pan" },
  { value: "tilt", label: "Tilt" },
  { value: "orbit", label: "Orbit" },
  { value: "tracking", label: "Tracking" },
];

export interface ShotTechnicalFields {
  lens?: string | null;
  support?: string | null;
  camera_motion?: string | null;
}

export function shotTechnicalSummary(shot: ShotTechnicalFields): string {
  return [shot.lens && `Lens ${shot.lens}`, shot.support, shot.camera_motion].filter(Boolean).join(" · ");
}
