import { coachingDe, coachingEn, coachingVi } from "./coaching-copy";

export const coachingAlternates = {
  en: "/coaching",
  de: "/de/coaching",
  vi: "/vi/coaching",
  "x-default": "/coaching",
} as const;

export const coachingLocalized = {
  "/coaching": { locale: "en", copy: coachingEn },
  "/de/coaching": { locale: "de", copy: coachingDe },
  "/vi/coaching": { locale: "vi", copy: coachingVi },
} as const;

export function coachingRoute(path: string) {
  return coachingLocalized[path as keyof typeof coachingLocalized];
}
