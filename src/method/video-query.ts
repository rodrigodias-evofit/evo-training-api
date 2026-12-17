export const DEFAULT_VIDEO_SEARCH_BASE_URL = 'https://www.youtube.com/results?search_query=';   // decisão L-23; nunca vazio
export const VIDEO_QUERY_RE = /^[a-z0-9 ]{3,80} execucao$/;
export const isValidVideoQuery = (q: string): boolean => !q.includes('&') && VIDEO_QUERY_RE.test(q);
const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
export function normalizeVideoQuery(raw: string): string {
  let s = raw; for (const [k, v] of Object.entries(ENTITIES)) s = s.split(k).join(v);
  s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s.endsWith(' execucao') && s !== 'execucao') s = `${s} execucao`;
  return s;
}
export const buildVideoSearchUrl = (baseUrl: string | undefined | null, query: string): string =>
  `${baseUrl && baseUrl.length > 0 ? baseUrl : DEFAULT_VIDEO_SEARCH_BASE_URL}${encodeURIComponent(query)}`;
