/**
 * Public-domain book fetch proxy for FolioTide.
 *
 * Fetches an EPUB from trusted public-domain sources and returns it to the
 * browser so the reader can import it into the local vault (offline-friendly).
 *
 * Supported query shapes:
 *   ?source=archive&ia=<internet-archive-identifier>
 *   ?source=gutenberg&id=<gutenberg-numeric-id>
 *   ?url=<https-direct-epub-url-on-allowlisted-host>
 *
 * Security: strict host/path allowlist (no open proxy / no SSRF to private hosts).
 */
import { Buffer } from 'node:buffer';

const MAX_BYTES = 15 * 1024 * 1024; // 15 MB cap (keeps serverless response sane)
const FETCH_TIMEOUT_MS = 20000;

const ALLOWED_HOSTS = new Set([
  'archive.org',
  'www.archive.org',
  'gutenberg.org',
  'www.gutenberg.org',
  'standardebooks.org',
  'www.standardebooks.org',
  'manybooks.net',
  'www.manybooks.net',
]);

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function isAllowedHost(hostname) {
  if (!hostname) return false;
  const h = hostname.toLowerCase();
  if (ALLOWED_HOSTS.has(h)) return true;
  // allow *.archive.org download subdomains if any
  if (h.endsWith('.archive.org')) return true;
  return false;
}

function isPrivateish(hostname) {
  const h = (hostname || '').toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '0.0.0.0') return true;
  if (h.endsWith('.local') || h.endsWith('.internal')) return true;
  // basic IPv4 private range check
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const a = [+m[1], +m[2], +m[3], +m[4]];
    if (a.some((n) => n > 255)) return true;
    if (a[0] === 10) return true;
    if (a[0] === 127) return true;
    if (a[0] === 192 && a[1] === 168) return true;
    if (a[0] === 172 && a[1] >= 16 && a[1] <= 31) return true;
    if (a[0] === 169 && a[1] === 254) return true;
    if (a[0] === 0) return true;
  }
  return false;
}

function assertSafeUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('Invalid URL'); }
  if (u.protocol !== 'https:') throw new Error('Only https URLs are allowed');
  if (isPrivateish(u.hostname)) throw new Error('Host not allowed');
  if (!isAllowedHost(u.hostname)) throw new Error('Host not allowlisted');
  return u;
}

async function fetchWithTimeout(url, opts = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...opts, signal: controller.signal, redirect: 'follow' });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

async function readBodyLimited(res, maxBytes) {
  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength && contentLength > maxBytes) {
    throw new Error(`File too large (${contentLength} bytes). Max ${maxBytes} bytes.`);
  }
  const ab = await res.arrayBuffer();
  if (ab.byteLength > maxBytes) {
    throw new Error(`File too large (${ab.byteLength} bytes). Max ${maxBytes} bytes.`);
  }
  return Buffer.from(ab);
}

function safeFilename(name, fallback) {
  const base = String(name || fallback || 'book.epub')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 120) || 'book.epub';
  return base.endsWith('.epub') ? base : base + '.epub';
}

async function resolveArchiveEpub(iaId) {
  const clean = String(iaId || '').trim();
  if (!clean || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,200}$/.test(clean)) {
    throw new Error('Invalid Internet Archive identifier');
  }
  const metaUrl = `https://archive.org/metadata/${encodeURIComponent(clean)}`;
  const metaRes = await fetchWithTimeout(metaUrl, { headers: { 'Accept': 'application/json', 'User-Agent': 'FolioTide/1.0 (+https://prism-grade.vercel.app)' } });
  if (!metaRes.ok) throw new Error(`Could not read Internet Archive metadata (${metaRes.status})`);
  const meta = await metaRes.json();
  const files = Array.isArray(meta?.files) ? meta.files : [];

  // Prefer a plain .epub (not *_abbyy.gz etc), avoid .epub images of scans when a better epub exists.
  const epubFiles = files.filter((f) => typeof f?.name === 'string' && /\.epub$/i.test(f.name));
  if (epubFiles.length === 0) {
    // Some items expose only other formats; surface a clear error.
    throw new Error('No EPUB file found in this Internet Archive item. Try opening the source page to pick another format.');
  }
  // Ranking: prefer non-generated, shorter path, smaller-but-real.
  epubFiles.sort((a, b) => {
    const score = (f) => {
      const n = f.name.toLowerCase();
      let s = 0;
      if (n.includes('_text.pdf') || n.includes('abbyy')) s += 50;
      if (n.includes('sample')) s += 20;
      if (n.includes('.images')) s += 2;
      if (n.endsWith('.epub')) s -= 5;
      // prefer files in root
      s += (n.split('/').length - 1) * 2;
      return s;
    };
    return score(a) - score(b);
  });
  const picked = epubFiles[0];
  const fileName = picked.name;
  const downloadUrl = `https://archive.org/download/${encodeURIComponent(clean)}/${encodeURIComponent(fileName).replace(/%2F/g, '/')}`;
  return { url: downloadUrl, filename: safeFilename(fileName, clean + '.epub') };
}

function resolveGutenbergEpub(id) {
  const clean = String(id || '').trim();
  if (!/^\d{1,10}$/.test(clean)) throw new Error('Invalid Gutenberg id');
  // Prefer epub3 images, then epub images, then noimages. We try in order at fetch time.
  const candidates = [
    `https://www.gutenberg.org/ebooks/${clean}.epub3.images`,
    `https://www.gutenberg.org/ebooks/${clean}.epub.images`,
    `https://www.gutenberg.org/ebooks/${clean}.epub.noimages`,
    `https://www.gutenberg.org/cache/epub/${clean}/pg${clean}-images.epub`,
    `https://www.gutenberg.org/cache/epub/${clean}/pg${clean}.epub`,
  ];
  return { candidates, filename: safeFilename(`gutenberg-${clean}.epub`, `gutenberg-${clean}.epub`) };
}

async function fetchGutenbergEpub(id) {
  const { candidates, filename } = resolveGutenbergEpub(id);
  let lastErr = null;
  for (const url of candidates) {
    try {
      const res = await fetchWithTimeout(url, {
        headers: {
          'Accept': 'application/epub+zip,application/octet-stream,*/*',
          'User-Agent': 'FolioTide/1.0 (+https://prism-grade.vercel.app)',
        },
      });
      if (!res.ok) { lastErr = new Error(`Gutenberg fetch failed (${res.status})`); continue; }
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      // Gutenberg sometimes returns HTML error pages with 200; guard by content-type/size sniff.
      if (ct.includes('text/html')) { lastErr = new Error('Gutenberg returned HTML instead of EPUB'); continue; }
      const buf = await readBodyLimited(res, MAX_BYTES);
      if (buf.length < 100) { lastErr = new Error('Gutenberg file too small'); continue; }
      return { buf, filename, sourceUrl: url, contentType: ct || 'application/epub+zip' };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Could not fetch Gutenberg EPUB');
}

async function proxyUrl(rawUrl) {
  const u = assertSafeUrl(rawUrl);
  // Only allow likely ebook/document paths or known hosts; keep it simple and safe.
  const p = u.pathname.toLowerCase();
  const looksLikeFile = p.endsWith('.epub') || p.includes('.epub') || p.includes('/download/') || p.includes('/ebooks/') || p.includes('/cache/epub/');
  if (!looksLikeFile) {
    throw new Error('Only direct EPUB/download URLs from allowlisted sources are supported');
  }
  const res = await fetchWithTimeout(u.toString(), {
    headers: {
      'Accept': 'application/epub+zip,application/octet-stream,*/*',
      'User-Agent': 'FolioTide/1.0 (+https://prism-grade.vercel.app)',
    },
  });
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) {
      throw new Error('This source blocked direct download (access-restricted or borrow-only). Try a public-domain title or a direct public EPUB link.');
    }
    throw new Error(`Upstream fetch failed (${res.status})`);
  }
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html') && !p.endsWith('.epub')) {
    throw new Error('Upstream returned a web page, not an EPUB file');
  }
  const buf = await readBodyLimited(res, MAX_BYTES);
  const head = buf.slice(0, 200).toString('utf8').trim().toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head')) {
    throw new Error('The source returned a web page instead of a downloadable EPUB (it may be borrow-only or require sign-in).');
  }
  const nameFromPath = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || 'book.epub');
  return {
    buf,
    filename: safeFilename(nameFromPath, 'book.epub'),
    sourceUrl: u.toString(),
    contentType: ct || 'application/epub+zip',
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.end();
    return;
  }
  if (req.method !== 'GET') {
    return json(res, 405, { error: 'Method not allowed' });
  }

  const source = String(req.query?.source || '').trim().toLowerCase();
  const ia = String(req.query?.ia || '').trim();
  const id = String(req.query?.id || '').trim();
  const rawUrl = String(req.query?.url || '').trim();
  const resolveOnly = String(req.query?.resolve || '').trim() === '1';

  try {
    let result = null;

    if (source === 'archive' && ia) {
      const resolved = await resolveArchiveEpub(ia);
      if (resolveOnly) {
        return json(res, 200, { ok: true, source: 'archive', ia, ...resolved });
      }
      const target = assertSafeUrl(resolved.url);
      const r = await fetchWithTimeout(target.toString(), {
        headers: { 'Accept': 'application/epub+zip,application/octet-stream,*/*', 'User-Agent': 'FolioTide/1.0 (+https://prism-grade.vercel.app)' },
      });
      if (!r.ok) {
        if (r.status === 401 || r.status === 403) {
          throw new Error('This Internet Archive item is borrow-only or access-restricted (not a free public-domain download). Try a public-domain title, or use the source link to borrow it on Internet Archive.');
        }
        throw new Error(`Internet Archive download failed (${r.status})`);
      }
      const ct = (r.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html')) {
        throw new Error('Internet Archive returned a web page instead of an EPUB file. This item may be borrow-only or unavailable for direct download.');
      }
      const buf = await readBodyLimited(r, MAX_BYTES);
      // Extra guard: tiny/HTML-ish payloads sometimes slip through with odd content-types.
      const head = buf.slice(0, 200).toString('utf8').trim().toLowerCase();
      if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head')) {
        throw new Error('This Internet Archive item did not return a downloadable EPUB (it may be borrow-only). Try a public-domain title, or use the source link.');
      }
      result = { buf, filename: resolved.filename, sourceUrl: resolved.url, contentType: ct || 'application/epub+zip' };
    } else if (source === 'gutenberg' && id) {
      result = await fetchGutenbergEpub(id);
    } else if (rawUrl) {
      // Direct URL mode (strict allowlist)
      const u = assertSafeUrl(rawUrl);
      // For archive.org/download URLs, let proxyUrl handle it.
      result = await proxyUrl(u.toString());
    } else {
      return json(res, 400, {
        error: 'Missing or invalid parameters.',
        usage: {
          archive: '/api/fetch-book?source=archive&ia=<internet-archive-id>',
          gutenberg: '/api/fetch-book?source=gutenberg&id=<gutenberg-numeric-id>',
          url: '/api/fetch-book?url=<https-epub-url-on-allowlisted-host>',
        },
        allowedHosts: Array.from(ALLOWED_HOSTS),
      });
    }

    if (!result || !result.buf || !result.buf.length) {
      return json(res, 502, { error: 'No book data returned from source.' });
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', result.contentType && result.contentType.includes('epub') ? 'application/epub+zip' : 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename.replace(/"/g, '')}"`);
    res.setHeader('Content-Length', String(result.buf.length));
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('X-Book-Source', result.sourceUrl || '');
    res.end(result.buf);
  } catch (err) {
    const message = err && err.message ? err.message : 'Failed to fetch book';
    const status = /Invalid|Missing|not allowlisted|Only https|not allowed|too large|No EPUB|borrow-only|access-restricted|sign-in|not a .*downloadable|returned a web page/i.test(message) ? 422 : 502;
    return json(res, status, { error: message });
  }
}
