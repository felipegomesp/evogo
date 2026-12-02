import dns from 'node:dns/promises';
import net from 'node:net';
import { log } from './log.mjs';

// O WhatsApp só mostra o "card" (título, descrição, miniatura) quando a mensagem é um link com preview.
// O /send/text do evogo manda o link puro; o /send/link aceita title/description/imgUrl. Aqui buscamos
// as tags Open Graph da página para montar esse card.
const URL_RE = /https?:\/\/[^\s<>"']+/i;
const PRIVATE = [/^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^0\./, /^(::1?|fc|fd|fe80)/i];

export const firstUrl = (text) => (text || '').match(URL_RE)?.[0].replace(/[).,;!?]+$/, '');

async function isPublic(host) {
  if (net.isIP(host)) return !PRIVATE.some((r) => r.test(host));
  try { return (await dns.lookup(host, { all: true })).every((a) => !PRIVATE.some((r) => r.test(a.address))); } catch { return false; }
}

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).trim();
function meta(html, ...keys) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const k = /(?:property|name)=["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (!keys.includes(k)) continue;
    const v = /content=(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    if (v) return decode(v[1] ?? v[2]);
  }
}

// Devolve {url,title,description,imgUrl} ou null (sem título = sem card).
export async function linkPreview(text) {
  const url = firstUrl(text);
  if (!url) return null;
  try {
    const u = new URL(url);
    if (!(await isPublic(u.hostname))) return null;
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(5000), headers: { 'user-agent': 'facebookexternalhit/1.1 (WhatsApp link preview)', accept: 'text/html' } });
    if (!res.ok || !/html/i.test(res.headers.get('content-type') || '')) return null;
    const html = (await res.text()).slice(0, 600_000);
    const title = meta(html, 'og:title', 'twitter:title') || decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '');
    if (!title) return null;
    const description = meta(html, 'og:description', 'twitter:description', 'description') || '';
    let imgUrl = meta(html, 'og:image', 'og:image:url', 'twitter:image');
    if (imgUrl) { try { imgUrl = new URL(imgUrl, res.url || url).href; } catch { imgUrl = undefined; } }
    return { url, title: title.slice(0, 200), description: description.slice(0, 300), imgUrl };
  } catch (e) { log.warn('preview de link falhou', { url, err: e.message }); return null; }
}
