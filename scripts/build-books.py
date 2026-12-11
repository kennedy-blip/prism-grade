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

def decode_entities(s):
    s = s.replace('&nbsp;', ' ').replace('&amp;', '&').replace('&lt;', '<').replace('&gt;', '>')
    s = s.replace('&quot;', '"').replace('&#39;', "'").replace('&rsquo;', "\u2019").replace('&lsquo;', "\u2018")
    s = s.replace('&rdquo;', "\u201d").replace('&ldquo;', "\u201c").replace('&mdash;', "\u2014").replace('&ndash;', "\u2013")
    s = re.sub(r'&#(\d+);', lambda m: chr(int(m.group(1))) if int(m.group(1)) < 0x110000 else '', s)
    s = re.sub(r'&#x([0-9a-fA-F]+);', lambda m: chr(int(m.group(1), 16)) if int(m.group(1), 16) < 0x110000 else '', s)
    return s

def strip_tags(s):
    s = re.sub(r'<[^>]+>', '', s)
    s = decode_entities(s)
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

def make_title_page(title, author, subtitle_line, note_line):
    return {
        'id': 'titlepage',
        'href': 'titlepage.xhtml',
        'title': 'Title Page',
        'body_html': '<div style="margin-top: 20%;">\n'
                    f'  <h1>{escape_xml(title)}</h1>\n'
                    f'  <p><strong>{escape_xml(author)}</strong></p>\n'
                    f'  <p><em>{escape_xml(subtitle_line)}</em></p>\n'
                    f'  <p style="margin-top:2em; font-size:0.9em;">{escape_xml(note_line)}</p>\n'
                    '</div>',
    }

def split_generic_chapters(body, heading_patterns):
    # Try multiple heading patterns, return (heading, html) list.
    for pat in heading_patterns:
        matches = list(re.finditer(pat, body, re.I|re.S))
        if len(matches) >= 2:
            sections = []
            for i, m in enumerate(matches):
                start = m.start()
                end = matches[i+1].start() if i+1 < len(matches) else len(body)
                heading_html = m.group(1) if m.lastindex else m.group(0)
                heading = strip_tags(heading_html)
                heading = re.sub(r'\s+', ' ', heading).strip()
                content = body[start:end]
                sections.append((heading, content))
            return sections
    return []

def extract_generic_book(src_path, title, author, identifier, sampler=False, sampler_max_chapters=0, heading_patterns=None, min_text=120):
    html = open(src_path, 'r', errors='ignore').read()
    body = extract_body(clean_gutenberg_html(html))

    if heading_patterns is None:
        heading_patterns = [
            r'(<h2\b[^>]*>(?:(?!</?h2\b).)*?(?:CHAPTER|Chapter|BOOK|Book|PART|Part|LETTER|Letter|STAVE|Stave|ADVENTURE|Adventure)\s+[IVXLC0-9A-Za-z\.]+[^<]*</h2>)',
            r'(<h2\b[^>]*>.*?</h2>)',
            r'(<h3\b[^>]*>.*?</h3>)',
            r'(<h1\b[^>]*>.*?</h1>)',
        ]

    sections = split_generic_chapters(body, heading_patterns)

    chapters = []
    chapter_num = 0
    for heading_text, content in sections:
        # skip TOC / contents / junk headings
        if heading_text.strip().lower() in ('contents', 'table of contents', 'illustrations', 'list of illustrations', 'index', 'by', ''):
            continue
        chapter_num += 1
        full_body = sanitize_chapter_body(content)
        # Trim end-of-book markers
        for marker in ['*** END OF THE PROJECT GUTENBERG', '*** END OF THIS PROJECT GUTENBERG', 'End of the Project Gutenberg', 'End of Project Gutenberg', 'THE END']:
            idx = full_body.upper().find(marker.upper())
            if idx > 200:
                full_body = full_body[:idx]
                break
        text_len = len(text_only(full_body))
        if text_len < min_text:
            chapter_num -= 1
            continue
        # Trim very large trailing license chunks (heuristic)
        for marker in ['Project Gutenberg License', 'PROJECT GUTENBERG EBOOK', '*** START: FULL LICENSE ***']:
            idx = full_body.find(marker)
            if idx > 2000:
                full_body = full_body[:idx]
                break
        chapters.append({
            'id': f"ch{chapter_num:02d}",
            'href': f"ch{chapter_num:02d}.xhtml",
            'title': heading_text or f'Chapter {chapter_num}',
            'body_html': full_body,
        })
        if sampler and sampler_max_chapters and chapter_num >= sampler_max_chapters:
            # keep only up to sampler_max_chapters (plus title page added later)
            chapters = chapters[:sampler_max_chapters]
            break

    # Fallback: single chapter
    if not chapters:
        full_body = sanitize_chapter_body(body)
        for marker in ['*** END OF THE PROJECT GUTENBERG', 'End of the Project Gutenberg', 'THE END']:
            idx = full_body.upper().find(marker.upper())
            if idx > 200:
                full_body = full_body[:idx]
                break
        chapters = [{
            'id': 'ch01',
            'href': 'ch01.xhtml',
            'title': title,
            'body_html': full_body,
        }]

    subtitle = ('Sampler · Public domain · Project Gutenberg' if sampler else 'Public domain · Project Gutenberg')
    note = ('This is a sampler bundled with FolioTide. The full text is public domain and available from Project Gutenberg.'
            if sampler else
            'This eBook is for the use of anyone anywhere in the United States and most other parts of the world at no cost and with almost no restrictions whatsoever. Public domain (Project Gutenberg).')
    title_page = make_title_page(title, author, subtitle, note)
    chapters.insert(0, title_page)
    return chapters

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

    # The Great Gatsby (full)
    gatsby_chapters = extract_generic_book(
        '/tmp/gatsby.htm',
        'The Great Gatsby', 'F. Scott Fitzgerald', 'urn:uuid:foliotide-gatsby-001',
        sampler=False,
        heading_patterns=[
            r'(<h2\b[^>]*>(?:(?!</?h2\b).)*?(?:CHAPTER|Chapter)\s+[IVXLC0-9]+[^<]*</h2>)',
            r'(<h2\b[^>]*>.*?</h2>)',
        ],
    )
    gatsby_meta = {'title': 'The Great Gatsby', 'author': 'F. Scott Fitzgerald', 'identifier': 'urn:uuid:foliotide-gatsby-001'}
    gatsby_path = os.path.join(OUT_DIR, 'the-great-gatsby.epub')
    build_epub(gatsby_meta, gatsby_chapters, gatsby_path)
    manifest.append({
        'id': 'bundled-gatsby',
        'file': '/books/the-great-gatsby.epub',
        'title': 'The Great Gatsby',
        'author': 'F. Scott Fitzgerald',
        'licence': 'Public domain · Project Gutenberg',
        'sampler': False,
        'description': 'The Jazz Age classic, bundled for offline reading (public domain).',
    })
    print(f"Gatsby: {len(gatsby_chapters)} chapters, {os.path.getsize(gatsby_path)} bytes")

    # Sherlock Holmes (full)
    sherlock_chapters = extract_generic_book(
        '/tmp/sherlock.htm',
        'The Adventures of Sherlock Holmes', 'Arthur Conan Doyle', 'urn:uuid:foliotide-sherlock-001',
        sampler=False,
        heading_patterns=[
            r'(<h3\b[^>]*>.*?</h3>)',
        ],
        min_text=200,
    )
    sherlock_meta = {'title': 'The Adventures of Sherlock Holmes', 'author': 'Arthur Conan Doyle', 'identifier': 'urn:uuid:foliotide-sherlock-001'}
    sherlock_path = os.path.join(OUT_DIR, 'the-adventures-of-sherlock-holmes.epub')
    build_epub(sherlock_meta, sherlock_chapters, sherlock_path)
    manifest.append({
        'id': 'bundled-sherlock',
        'file': '/books/the-adventures-of-sherlock-holmes.epub',
        'title': 'The Adventures of Sherlock Holmes',
        'author': 'Arthur Conan Doyle',
        'licence': 'Public domain · Project Gutenberg',
        'sampler': False,
        'description': 'Twelve Sherlock Holmes mysteries, bundled for offline reading (public domain).',
    })
    print(f"Sherlock: {len(sherlock_chapters)} chapters, {os.path.getsize(sherlock_path)} bytes")

    # Wizard of Oz (full)
    oz_chapters = extract_generic_book(
        '/tmp/oz.htm',
        'The Wonderful Wizard of Oz', 'L. Frank Baum', 'urn:uuid:foliotide-oz-001',
        sampler=False,
        heading_patterns=[
            r'(<h3\b[^>]*>(?:(?!</?h3\b).)*?\d+\.\s+[^<]+</h3>)',
            r'(<h2\b[^>]*>(?:(?!</?h2\b).)*?(?:Chapter|CHAPTER)\s+[IVXLC0-9]+[^<]*</h2>)',
            r'(<h3\b[^>]*>.*?</h3>)',
        ],
    )
    oz_meta = {'title': 'The Wonderful Wizard of Oz', 'author': 'L. Frank Baum', 'identifier': 'urn:uuid:foliotide-oz-001'}
    oz_path = os.path.join(OUT_DIR, 'the-wonderful-wizard-of-oz.epub')
    build_epub(oz_meta, oz_chapters, oz_path)
    manifest.append({
        'id': 'bundled-oz',
        'file': '/books/the-wonderful-wizard-of-oz.epub',
        'title': 'The Wonderful Wizard of Oz',
        'author': 'L. Frank Baum',
        'licence': 'Public domain · Project Gutenberg',
        'sampler': False,
        'description': 'Dorothy\'s journey to Oz, bundled for offline reading (public domain).',
    })
    print(f"Oz: {len(oz_chapters)} chapters, {os.path.getsize(oz_path)} bytes")

    # The Yellow Wallpaper (full short story)
    yellow_chapters = extract_generic_book(
        '/tmp/yellow.htm',
        'The Yellow Wallpaper', 'Charlotte Perkins Gilman', 'urn:uuid:foliotide-yellow-001',
        sampler=False,
        heading_patterns=[
            r'(<h2\b[^>]*>.*?</h2>)',
        ],
    )
    yellow_meta = {'title': 'The Yellow Wallpaper', 'author': 'Charlotte Perkins Gilman', 'identifier': 'urn:uuid:foliotide-yellow-001'}
    yellow_path = os.path.join(OUT_DIR, 'the-yellow-wallpaper.epub')
    build_epub(yellow_meta, yellow_chapters, yellow_path)
    manifest.append({
        'id': 'bundled-yellow-wallpaper',
        'file': '/books/the-yellow-wallpaper.epub',
        'title': 'The Yellow Wallpaper',
        'author': 'Charlotte Perkins Gilman',
        'licence': 'Public domain · Project Gutenberg',
        'sampler': False,
        'description': 'A powerful short story, bundled for offline reading (public domain).',
    })
    print(f"Yellow Wallpaper: {len(yellow_chapters)} chapters, {os.path.getsize(yellow_path)} bytes")

    # Dracula (sampler - first 5 chapters to keep bundle reasonable)
    dracula_chapters = extract_generic_book(
        '/tmp/dracula.htm',
        'Dracula', 'Bram Stoker', 'urn:uuid:foliotide-dracula-001',
        sampler=True,
        sampler_max_chapters=6,  # title + first 5 content sections
        heading_patterns=[
            r'(<h2\b[^>]*>(?:(?!</?h2\b).)*?(?:CHAPTER|Chapter)\s+[IVXLC0-9]+[^<]*</h2>)',
            r'(<h2\b[^>]*>.*?</h2>)',
        ],
    )
    dracula_meta = {'title': 'Dracula (Sampler)', 'author': 'Bram Stoker', 'identifier': 'urn:uuid:foliotide-dracula-001'}
    dracula_path = os.path.join(OUT_DIR, 'dracula-sampler.epub')
    build_epub(dracula_meta, dracula_chapters, dracula_path)
    manifest.append({
        'id': 'bundled-dracula',
        'file': '/books/dracula-sampler.epub',
        'title': 'Dracula',
        'author': 'Bram Stoker',
        'licence': 'Public domain · Project Gutenberg · Sampler',
        'sampler': True,
        'description': 'An opening sampler of Bram Stoker\'s Dracula (public domain). Full text available from Project Gutenberg.',
    })
    print(f"Dracula: {len(dracula_chapters)} chapters, {os.path.getsize(dracula_path)} bytes")

    # A Tale of Two Cities (sampler)
    two_cities_chapters = extract_generic_book(
        '/tmp/two_cities.htm',
        'A Tale of Two Cities', 'Charles Dickens', 'urn:uuid:foliotide-twocities-001',
        sampler=True,
        sampler_max_chapters=6,
        heading_patterns=[
            r'(<h2\b[^>]*>(?:(?!</?h2\b).)*?(?:CHAPTER|Chapter)\s+[IVXLC0-9]+[^<]*</h2>)',
            r'(<h2\b[^>]*>.*?</h2>)',
        ],
    )
    two_cities_meta = {'title': 'A Tale of Two Cities (Sampler)', 'author': 'Charles Dickens', 'identifier': 'urn:uuid:foliotide-twocities-001'}
    two_cities_path = os.path.join(OUT_DIR, 'a-tale-of-two-cities-sampler.epub')
    build_epub(two_cities_meta, two_cities_chapters, two_cities_path)
    manifest.append({
        'id': 'bundled-two-cities',
        'file': '/books/a-tale-of-two-cities-sampler.epub',
        'title': 'A Tale of Two Cities',
        'author': 'Charles Dickens',
        'licence': 'Public domain · Project Gutenberg · Sampler',
        'sampler': True,
        'description': 'An opening sampler of Dickens\'s classic (public domain). Full text available from Project Gutenberg.',
    })
    print(f"Two Cities: {len(two_cities_chapters)} chapters, {os.path.getsize(two_cities_path)} bytes")

    sources = [
        {
            "id": "gutenberg",
            "name": "Project Gutenberg",
            "url": "https://www.gutenberg.org/",
            "description": "75,000+ free public-domain ebooks. Download EPUBs directly with no account or DRM.",
            "badge": "EPUB · No account",
            "license": "Public domain (US)"
        },
        {
            "id": "standard-ebooks",
            "name": "Standard Ebooks",
            "url": "https://standardebooks.org/",
            "description": "Carefully formatted, high-quality public-domain editions (EPUB/azw3/kepub). Free to download.",
            "badge": "Curated · EPUB",
            "license": "Public domain"
        },
        {
            "id": "open-library",
            "name": "Open Library",
            "url": "https://openlibrary.org/",
            "description": "Millions of books with borrowing and public-domain access. A trusted Internet Archive project.",
            "badge": "Borrow / Read",
            "license": "Mixed (public domain + lending)"
        },
        {
            "id": "internet-archive",
            "name": "Internet Archive Books",
            "url": "https://archive.org/details/texts",
            "description": "Huge public-domain library with downloadable formats, including EPUB where available.",
            "badge": "Archive · EPUB",
            "license": "Mixed (public domain + lending)"
        },
        {
            "id": "manybooks",
            "name": "ManyBooks",
            "url": "https://manybooks.net/",
            "description": "Thousands of free public-domain ebooks in multiple formats, including EPUB. No DRM.",
            "badge": "Free · EPUB",
            "license": "Public domain / free"
        }
    ]
    with open(os.path.join(OUT_DIR, 'manifest.json'), 'w') as f:
        json.dump({ 'books': manifest, 'sources': sources }, f, indent=2)
    print('Manifest written.')

if __name__ == '__main__':
    main()
