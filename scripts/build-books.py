#!/usr/bin/env python3
"""
Build bundled public-domain EPUBs for FolioTide.

- Alice's Adventures in Wonderland (Lewis Carroll) — full text (public domain, Project Gutenberg)
- Pride and Prejudice (Jane Austen) — Chapter 1 sampler (public domain, Project Gutenberg)
- Frankenstein (Mary Wollstonecraft Shelley) — Letter 1 sampler (public domain, Project Gutenberg)

Outputs:
  public/books/alices-adventures-in-wonderland.epub
  public/books/pride-and-prejudice-sampler.epub
  public/books/frankenstein-sampler.epub
  public/books/manifest.json
"""
import base64
import json
import os
import re
import zipfile
from io import BytesIO
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'public', 'books')
os.makedirs(OUT_DIR, exist_ok=True)

def clean_gutenberg_html(html):
    """Strip Gutenberg header/footer and scripts/styles."""
    # Remove head
    html = re.sub(r'<head\b[^>]*>.*?</head\s*>', ' ', html, flags=re.I|re.S)
    # Remove scripts/styles
    html = re.sub(r'<script\b[^>]*>.*?</script\s*>', ' ', html, flags=re.I|re.S)
    html = re.sub(r'<style\b[^>]*>.*?</style\s*>', ' ', html, flags=re.I|re.S)
    # Remove HTML comments
    html = re.sub(r'<!--.*?-->', ' ', html, flags=re.S)
    # Remove Gutenberg boilerplate pre blocks at start/end
    # (often <pre> blocks with license text)
    html = re.sub(r'<pre\b[^>]*>\s*Project Gutenberg.*?</pre\s*>', ' ', html, flags=re.I|re.S)
    html = re.sub(r'<pre\b[^>]*>\s*End of (the )?Project Gutenberg.*?</pre\s*>', ' ', html, flags=re.I|re.S)
    # Remove page anchors like <a name="..." /> or pagenum spans
    html = re.sub(r'<span class="pagenum"[^>]*>.*?</span\s*>', ' ', html, flags=re.I|re.S)
    html = re.sub(r'<a\s+name="[^"]*"\s*></a>', ' ', html, flags=re.I)
    return html

def text_only(html):
    s = html
    s = re.sub(r'<br\s*/?>', '\n', s, flags=re.I)
    s = re.sub(r'</(p|div|h[1-6]|li|blockquote|tr)\s*>', '\n', s, flags=re.I)
    s = re.sub(r'<[^>]+>', ' ', s)
    s = s.replace('&nbsp;', ' ').replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>')
    s = s.replace('&quot;', '"').replace('&#39;', "'").replace('&rsquo;', "'").replace('&lsquo;', "'")
    s = s.replace('&rdquo;', '"').replace('&ldquo;', '"').replace('&mdash;', '—').replace('&ndash;', '–')
    s = re.sub(r'&#(\d+);', lambda m: chr(int(m.group(1))) if int(m.group(1)) < 0x110000 else '', s)
    s = re.sub(r'[ \t]+', ' ', s)
    s = re.sub(r'\n\s*\n+', '\n\n', s)
    return s.strip()

def strip_tags(s):
    s = re.sub(r'<[^>]+>', '', s)
    s = s.replace('&nbsp;', ' ').replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>')
    s = re.sub(r'\s+', ' ', s).strip()
    return s

def extract_body(html):
    m = re.search(r'<body\b[^>]*>(.*?)</body\s*>', html, re.I|re.S)
    return m.group(1) if m else html

def split_by_headings(body, heading_re):
    """Return list of (heading_text, content_html) sections."""
    matches = list(re.finditer(heading_re, body, re.I|re.S))
    sections = []
    if not matches:
        return [('Content', body)]
    for i, m in enumerate(matches):
        start = m.start()
        end = matches[i+1].start() if i+1 < len(matches) else len(body)
        heading_html = m.group(1) if m.lastindex else m.group(0)
        heading = strip_tags(heading_html)
        content = body[start:end]
        sections.append((heading, content))
    return sections

def make_xhtml(title, body_html):
    # Basic XHTML wrapper
    body_html = body_html.strip()
    # Remove outer h2 that duplicates title in some cases? keep it.
    return f"""<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head>
  <meta charset="utf-8" />
  <title>{escape_xml(title)}</title>
  <link rel="stylesheet" type="text/css" href="styles.css" />
</head>
<body>
{body_html}
</body>
</html>"""

def escape_xml(s):
    return s.replace('&','&amp;').replace('<','&lt;').replace('>','&gt;').replace('"','&quot;').replace("'",'&apos;')

def make_container():
    return """<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>"""

def make_opf(meta, chapters):
    manifest_items = ['    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
                      '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
                      '    <item id="css" href="styles.css" media-type="text/css"/>']
    spine_items = []
    for ch in chapters:
        manifest_items.append(f'    <item id="{ch["id"]}" href="{ch["href"]}" media-type="application/xhtml+xml"/>')
        spine_items.append(f'    <itemref idref="{ch["id"]}"/>')
    manifest = "\n".join(manifest_items)
    spine = "\n".join(spine_items)
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>{escape_xml(meta["title"])}</dc:title>
    <dc:creator>{escape_xml(meta["author"])}</dc:creator>
    <dc:language>en</dc:language>
    <dc:identifier id="bookid">{escape_xml(meta["identifier"])}</dc:identifier>
    <dc:publisher>Project Gutenberg (public domain)</dc:publisher>
    <dc:rights>Public domain in the USA.</dc:rights>
    <meta property="dcterms:modified">2025-01-01T00:00:00Z</meta>
  </metadata>
  <manifest>
{manifest}
  </manifest>
  <spine toc="ncx">
{spine}
  </spine>
</package>"""

def make_ncx(meta, chapters):
    navpoints = []
    for i, ch in enumerate(chapters, 1):
        navpoints.append(f"""    <navPoint id="navPoint-{i}" playOrder="{i}">
      <navLabel><text>{escape_xml(ch["title"])}</text></navLabel>
      <content src="{ch["href"]}"/>
    </navPoint>""")
    return f"""<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="{escape_xml(meta["identifier"])}"/>
  </head>
  <docTitle><text>{escape_xml(meta["title"])}</text></docTitle>
  <navMap>
{chr(10).join(navpoints)}
  </navMap>
</ncx>"""

def make_nav(meta, chapters):
    items = []
    for ch in chapters:
        items.append(f'        <li><a href="{ch["href"]}">{escape_xml(ch["title"])}</a></li>')
    return f"""<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head>
  <meta charset="utf-8" />
  <title>Navigation</title>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Table of Contents</h1>
    <ol>
{chr(10).join(items)}
    </ol>
  </nav>
</body>
</html>"""

def make_css():
    return """
body { margin: 1em; line-height: 1.6; font-family: Georgia, "Times New Roman", serif; }
h1, h2, h3 { line-height: 1.2; margin: 1.2em 0 0.6em; }
p { margin: 0 0 1em 0; text-indent: 0; }
p + p { text-indent: 1.2em; }
.chapter-title { margin-top: 1.5em; margin-bottom: 1em; }
"""

def build_epub(meta, chapters, out_path):
    # chapters: [{id, href, title, body_html}]
    with zipfile.ZipFile(out_path, 'w') as z:
        # mimetype must be first, stored
        z.writestr('mimetype', 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
        z.writestr('META-INF/container.xml', make_container(), compress_type=zipfile.ZIP_STORED)
        z.writestr('OEBPS/content.opf', make_opf(meta, chapters), compress_type=zipfile.ZIP_STORED)
        z.writestr('OEBPS/toc.ncx', make_ncx(meta, chapters), compress_type=zipfile.ZIP_STORED)
        z.writestr('OEBPS/nav.xhtml', make_nav(meta, chapters), compress_type=zipfile.ZIP_STORED)
        z.writestr('OEBPS/styles.css', make_css(), compress_type=zipfile.ZIP_STORED)
        for ch in chapters:
            xhtml = make_xhtml(ch['title'], ch['body_html'])
            z.writestr(f"OEBPS/{ch['href']}", xhtml, compress_type=zipfile.ZIP_STORED)
    return out_path

def sanitize_chapter_body(html):
    # Remove nested h2 heading tags that are just the chapter marker (keep content)
    # but keep the heading text inside. We'll keep the full body as-is mostly.
    # Remove images (we're not bundling Gutenberg images)
    html = re.sub(r'<img\b[^>]*>', '', html, flags=re.I)
    # Remove inline style attributes (we use our own CSS)
    html = re.sub(r'\s+style="[^"]*"', '', html, flags=re.I)
    html = re.sub(r"\s+style='[^']*'", '', html, flags=re.I)
    # Remove class attributes (optional, but keeps it clean)
    # Keep class for now, doesn't hurt.
    # Remove empty anchors
    html = re.sub(r'<a\b[^>]*>\s*</a>', '', html, flags=re.I)
    # Remove scripts
    html = re.sub(r'<script\b[^>]*>.*?</script\s*>', '', html, flags=re.I|re.S)
    # Remove forms
    html = re.sub(r'<form\b[^>]*>.*?</form\s*>', '', html, flags=re.I|re.S)
    return html.strip()

def extract_alice():
    html = open('/tmp/alice.htm', 'r', errors='ignore').read()
    body = extract_body(clean_gutenberg_html(html))

    # Split on CHAPTER headings (h2)
    # Pattern: <h2 ...>CHAPTER ...</h2>
    pattern = r'(<h2\b[^>]*>(?:(?!</?h2\b).)*?CHAPTER\s+[IVXLC0-9]+(?:(?!</?h2\b).)*?</h2>)'
    parts = re.split(pattern, body, flags=re.I|re.S)

    # parts[0] is pre-chapter content (title/TOC) - skip or use as intro
    chapters = []
    chapter_num = 0
    i = 1
    while i < len(parts):
        heading_html = parts[i]
        content = parts[i+1] if i+1 < len(parts) else ''
        heading_text = strip_tags(heading_html)
        # Clean up heading text
        heading_text = re.sub(r'\s+', ' ', heading_text).strip()
        # Skip TOC heading
        if heading_text.lower() == 'contents':
            i += 2
            continue
        chapter_num += 1
        chapter_id = f"ch{chapter_num:02d}"
        # The heading_html contains the h2, content follows
        full_body = heading_html + "\n" + content
        full_body = sanitize_chapter_body(full_body)
        # Trim at end-of-book markers
        for marker in ['THE END', 'End of Project Gutenberg', '*** END OF']:
            idx = full_body.upper().find(marker.upper())
            if idx > 500:
                full_body = full_body[:idx]
                break
        # Skip if too small
        text_len = len(text_only(full_body))
        if text_len < 100:
            i += 2
            continue
        chapters.append({
            'id': chapter_id,
            'href': f"{chapter_id}.xhtml",
            'title': heading_text,
            'body_html': full_body,
        })
        i += 2

    # Add a small title page
    title_page = {
        'id': 'titlepage',
        'href': 'titlepage.xhtml',
        'title': 'Title Page',
        'body_html': '''<div style="margin-top: 20%;">
  <h1>Alice&rsquo;s Adventures in Wonderland</h1>
  <p><strong>Lewis Carroll</strong></p>
  <p><em>Public domain &middot; Project Gutenberg</em></p>
  <p style="margin-top:2em; font-size:0.9em;">This eBook is for the use of anyone anywhere in the United States and most other parts of the world at no cost and with almost no restrictions whatsoever. You may copy it, give it away or re-use it under the terms of the Project Gutenberg License.</p>
</div>''',
    }
    chapters.insert(0, title_page)
    return chapters

def extract_pride_sampler():
    html = open('/tmp/pride.htm', 'r', errors='ignore').read()
    body = extract_body(clean_gutenberg_html(html))

    # Split on Chapter headings
    pattern = r'(<h2\b[^>]*>\s*Chapter\s+1\s*</h2>)'
    m = re.search(pattern, body, re.I|re.S)
    if not m:
        # try broader
        pattern = r'(<h2\b[^>]*>.*?Chapter\s+1.*?</h2>)'
        m = re.search(pattern, body, re.I|re.S)
    if not m:
        raise RuntimeError('Could not find Chapter 1 in Pride and Prejudice')

    start = m.start()
    # Find Chapter 2
    m2 = re.search(r'<h2\b[^>]*>\s*Chapter\s+2\s*</h2>', body[m.end():], re.I|re.S)
    if m2:
        end = m.end() + m2.start()
    else:
        end = min(start + 30000, len(body))

    content = body[start:end]
    content = sanitize_chapter_body(content)

    title_page = {
        'id': 'titlepage',
        'href': 'titlepage.xhtml',
        'title': 'Title Page',
        'body_html': '''<div style="margin-top: 20%;">
  <h1>Pride and Prejudice</h1>
  <p><strong>Jane Austen</strong></p>
  <p><em>Sampler (Chapter 1) &middot; Public domain &middot; Project Gutenberg</em></p>
  <p style="margin-top:2em; font-size:0.9em;">This is a first-chapter sampler bundled with FolioTide. The full text is public domain and available from Project Gutenberg.</p>
</div>''',
    }
    chapter = {
        'id': 'ch01',
        'href': 'ch01.xhtml',
        'title': 'Chapter 1',
        'body_html': content,
    }
    return [title_page, chapter]

def extract_frankenstein_sampler():
    html = open('/tmp/frankenstein.htm', 'r', errors='ignore').read()
    body = extract_body(clean_gutenberg_html(html))

    # Find Letter 1
    pattern = r'(<h3\b[^>]*>\s*Letter\s+1\s*</h3>)'
    m = re.search(pattern, body, re.I|re.S)
    if not m:
        raise RuntimeError('Could not find Letter 1 in Frankenstein')

    start = m.start()
    # Find Letter 2
    m2 = re.search(r'<h3\b[^>]*>\s*Letter\s+2\s*</h3>', body[m.end():], re.I|re.S)
    if m2:
        end = m.end() + m2.start()
    else:
        end = min(start + 30000, len(body))

    content = body[start:end]
    content = sanitize_chapter_body(content)

    title_page = {
        'id': 'titlepage',
        'href': 'titlepage.xhtml',
        'title': 'Title Page',
        'body_html': '''<div style="margin-top: 20%;">
  <h1>Frankenstein; or, The Modern Prometheus</h1>
  <p><strong>Mary Wollstonecraft Shelley</strong></p>
  <p><em>Sampler (Letter 1) &middot; Public domain &middot; Project Gutenberg</em></p>
  <p style="margin-top:2em; font-size:0.9em;">This is a first-letter sampler bundled with FolioTide. The full text is public domain and available from Project Gutenberg.</p>
</div>''',
    }
    chapter = {
        'id': 'ch01',
        'href': 'ch01.xhtml',
        'title': 'Letter 1',
        'body_html': content,
    }
    return [title_page, chapter]

def main():
    manifest = []

    # Alice (full)
    alice_chapters = extract_alice()
    alice_meta = {
        'title': "Alice's Adventures in Wonderland",
        'author': 'Lewis Carroll',
        'identifier': 'urn:uuid:foliotide-alice-001',
    }
    alice_path = os.path.join(OUT_DIR, 'alices-adventures-in-wonderland.epub')
    build_epub(alice_meta, alice_chapters, alice_path)
    manifest.append({
        'id': 'bundled-alice',
        'file': '/books/alices-adventures-in-wonderland.epub',
        'title': "Alice's Adventures in Wonderland",
        'author': 'Lewis Carroll',
        'licence': 'Public domain · Project Gutenberg',
        'sampler': False,
        'description': 'The full public-domain classic, bundled for offline reading.',
    })
    print(f"Alice: {len(alice_chapters)} chapters, {os.path.getsize(alice_path)} bytes")

    # Pride and Prejudice (sampler)
    pride_chapters = extract_pride_sampler()
    pride_meta = {
        'title': 'Pride and Prejudice (Sampler)',
        'author': 'Jane Austen',
        'identifier': 'urn:uuid:foliotide-pride-001',
    }
    pride_path = os.path.join(OUT_DIR, 'pride-and-prejudice-sampler.epub')
    build_epub(pride_meta, pride_chapters, pride_path)
    manifest.append({
        'id': 'bundled-pride',
        'file': '/books/pride-and-prejudice-sampler.epub',
        'title': 'Pride and Prejudice',
        'author': 'Jane Austen',
        'licence': 'Public domain · Project Gutenberg · Sampler',
        'sampler': True,
        'description': 'A first-chapter sampler of Jane Austen\'s classic (public domain).',
    })
    print(f"Pride: {len(pride_chapters)} chapters, {os.path.getsize(pride_path)} bytes")

    # Frankenstein (sampler)
    frank_chapters = extract_frankenstein_sampler()
    frank_meta = {
        'title': 'Frankenstein (Sampler)',
        'author': 'Mary Wollstonecraft Shelley',
        'identifier': 'urn:uuid:foliotide-frankenstein-001',
    }
    frank_path = os.path.join(OUT_DIR, 'frankenstein-sampler.epub')
    build_epub(frank_meta, frank_chapters, frank_path)
    manifest.append({
        'id': 'bundled-frankenstein',
        'file': '/books/frankenstein-sampler.epub',
        'title': 'Frankenstein',
        'author': 'Mary Wollstonecraft Shelley',
        'licence': 'Public domain · Project Gutenberg · Sampler',
        'sampler': True,
        'description': 'A first-letter sampler of Mary Shelley\'s classic (public domain).',
    })
    print(f"Frankenstein: {len(frank_chapters)} chapters, {os.path.getsize(frank_path)} bytes")

    with open(os.path.join(OUT_DIR, 'manifest.json'), 'w') as f:
        json.dump({ 'books': manifest }, f, indent=2)
    print('Manifest written.')

if __name__ == '__main__':
    main()
