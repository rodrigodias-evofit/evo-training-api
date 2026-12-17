import { describe, expect, it } from 'vitest';
import { buildVideoSearchUrl, DEFAULT_VIDEO_SEARCH_BASE_URL, isValidVideoQuery, normalizeVideoQuery, VIDEO_QUERY_RE } from './video-query.js';

describe('video-query', () => {
  it('normaliza acentos, maiúsculas e entidades', () => {
    expect(normalizeVideoQuery('Front Squat Agachamento Frontal')).toBe('front squat agachamento frontal execucao');
    expect(normalizeVideoQuery('sled push &amp; empurrar treno')).toBe('sled push empurrar treno execucao');
    expect(normalizeVideoQuery('Remada Unilateral')).toBe('remada unilateral execucao');
    expect(normalizeVideoQuery('Avanço')).toBe('avanco execucao');
  });
  it('não duplica o sufixo', () => {
    expect(normalizeVideoQuery('front squat execucao')).toBe('front squat execucao');
    expect(normalizeVideoQuery('Front Squat Execução')).toBe('front squat execucao');
  });
  it('o resultado normalizado é válido', () => {
    expect(isValidVideoQuery(normalizeVideoQuery('Sled Push &amp; Empurrar Treno'))).toBe(true);
  });
  it('validação', () => {
    expect(isValidVideoQuery('front squat agachamento frontal execucao')).toBe(true);
    for (const q of ['front squat & execucao', 'Agachamento execucao', 'agachamento', '', 'ab execucao']) expect(isValidVideoQuery(q), q).toBe(false);
  });
  it('limites de tamanho: 80 caracteres passam, 81 não, 3 passam', () => {
    expect(isValidVideoQuery(`${'a'.repeat(80)} execucao`)).toBe(true);
    expect(isValidVideoQuery(`${'a'.repeat(81)} execucao`)).toBe(false);
    expect(isValidVideoQuery('abc execucao')).toBe(true);
    expect(VIDEO_QUERY_RE.source).toContain('execucao');
  });
  it('URL: base vazia usa a padrão; base própria é respeitada; nunca leva dado além da consulta', () => {
    expect(DEFAULT_VIDEO_SEARCH_BASE_URL).toBe('https://www.youtube.com/results?search_query=');
    expect(buildVideoSearchUrl('', 'a b execucao')).toBe('https://www.youtube.com/results?search_query=a%20b%20execucao');
    expect(buildVideoSearchUrl(undefined, 'a b execucao')).toBe('https://www.youtube.com/results?search_query=a%20b%20execucao');
    expect(buildVideoSearchUrl(null, 'a')).toContain(DEFAULT_VIDEO_SEARCH_BASE_URL);
    expect(buildVideoSearchUrl('https://exemplo.test/?q=', 'a b')).toBe('https://exemplo.test/?q=a%20b');
  });
});
