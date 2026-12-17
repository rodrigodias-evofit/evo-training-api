// As seis autorizações, sempre nesta ordem (HIST-ET-010).
export const CONSENT_KINDS = ['health', 'health_diary', 'meal_ai', 'album', 'album_coach', 'bodyfat'] as const;
export type ConsentKind = (typeof CONSENT_KINDS)[number];
