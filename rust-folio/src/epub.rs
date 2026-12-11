/// epub.rs — OCF/OPF/NCX/NAV parser + FOLIO-CFI
/// Rust mirror of src/engines/epubParse.js
///
/// ZIP: EOCD + central directory. Method 0 (stored) supported always;
/// method 8 (deflate) behind the `deflate` feature (flate2).
/// Golden fixtures use stored entries only.

use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EpubMetadata {
    pub title: String,
    pub creator: String,
    pub language: String,
    pub identifier: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TocItem {
    pub label: String,
    pub src: String,
    pub children: Vec<TocItem>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpineItem {
    pub idref: String,
    pub href: String,
    pub linear: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedEpub {
    pub metadata: EpubMetadata,
    pub spine: Vec<SpineItem>,
    pub toc: Vec<TocItem>,
    pub toc_source: String,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cfi {
    pub spine_index: usize,
    pub idref: String,
    pub element_steps: Vec<usize>,
    pub char_offset: usize,
}

// ---------- ZIP (stored-only core; deflate behind feature) ----------

#[derive(Debug, Clone)]
pub struct ZipEntry {
    pub name: String,
    pub compression_method: u16,
    pub compressed_size: u32,
    pub uncompressed_size: u32,
    pub local_header_offset: u32,
}

fn read_u16_le(bytes: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([bytes[off], bytes[off + 1]])
}
fn read_u32_le(bytes: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]])
}

pub fn parse_zip(bytes: &[u8]) -> Result<BTreeMap<String, Vec<u8>>, String> {
    if bytes.len() < 22 {
        return Err("ZIP: too small".to_string());
    }
    // Find EOCD
    let mut eocd: Option<usize> = None;
    let min_eocd = if bytes.len() > 65557 { bytes.len() - 65557 } else { 0 };
    let mut i = bytes.len() as i64 - 22;
    while i >= min_eocd as i64 {
        let iu = i as usize;
        if read_u32_le(bytes, iu) == 0x06054b50 {
            eocd = Some(iu);
            break;
        }
        i -= 1;
    }
    let eocd = eocd.ok_or_else(|| "ZIP: End of Central Directory not found".to_string())?;
    let total_entries = read_u16_le(bytes, eocd + 10) as usize;
    let central_dir_offset = read_u32_le(bytes, eocd + 16) as usize;

    let mut ptr = central_dir_offset;
    let mut cd_entries: Vec<ZipEntry> = Vec::with_capacity(total_entries);
    for _ in 0..total_entries {
        if ptr + 46 > bytes.len() {
            return Err("ZIP: central directory truncated".to_string());
        }
        let sig = read_u32_le(bytes, ptr);
        if sig != 0x02014b50 {
            return Err(format!("ZIP: bad central directory signature at {}", ptr));
        }
        let compression_method = read_u16_le(bytes, ptr + 10);
        let compressed_size = read_u32_le(bytes, ptr + 20);
        let uncompressed_size = read_u32_le(bytes, ptr + 24);
        let file_name_length = read_u16_le(bytes, ptr + 28) as usize;
        let extra_length = read_u16_le(bytes, ptr + 30) as usize;
        let comment_length = read_u16_le(bytes, ptr + 32) as usize;
        let local_header_offset = read_u32_le(bytes, ptr + 42);
        let name_bytes = &bytes[ptr + 46..ptr + 46 + file_name_length];
        let name = String::from_utf8(name_bytes.to_vec()).map_err(|_| "ZIP: invalid UTF-8 name".to_string())?;
        cd_entries.push(ZipEntry {
            name,
            compression_method,
            compressed_size,
            uncompressed_size,
            local_header_offset,
        });
        ptr += 46 + file_name_length + extra_length + comment_length;
    }

    let mut entries: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for ent in cd_entries.iter() {
        let lh = ent.local_header_offset as usize;
        if lh + 30 > bytes.len() {
            return Err(format!("ZIP: local header truncated for {}", ent.name));
        }
        let sig = read_u32_le(bytes, lh);
        if sig != 0x04034b50 {
            return Err(format!("ZIP: bad local header signature for {}", ent.name));
        }
        let method = read_u16_le(bytes, lh + 8);
        let mut compressed_size = read_u32_le(bytes, lh + 18);
        let mut uncompressed_size = read_u32_le(bytes, lh + 22);
        if compressed_size == 0 || uncompressed_size == 0 {
            compressed_size = ent.compressed_size;
            uncompressed_size = ent.uncompressed_size;
        }
        let name_len = read_u16_le(bytes, lh + 26) as usize;
        let extra_len = read_u16_le(bytes, lh + 28) as usize;
        let data_start = lh + 30 + name_len + extra_len;
        let data_end = data_start + compressed_size as usize;
        if data_end > bytes.len() {
            return Err(format!("ZIP: data truncated for {}", ent.name));
        }
        let compressed = &bytes[data_start..data_end];
        let data = match method {
            0 => compressed.to_vec(),
            8 => inflate_raw(compressed, uncompressed_size as usize)?,
            _ => return Err(format!("ZIP: unsupported compression method {} for {}", method, ent.name)),
        };
        entries.insert(ent.name.clone(), data);
    }

    Ok(entries)
}

#[cfg(feature = "deflate")]
fn inflate_raw(compressed: &[u8], _expected_size: usize) -> Result<Vec<u8>, String> {
    use std::io::Read;
    let mut decoder = flate2::read::DeflateDecoder::new(compressed);
    let mut out = Vec::new();
    decoder.read_to_end(&mut out).map_err(|e| format!("ZIP deflate error: {}", e))?;
    Ok(out)
}

#[cfg(not(feature = "deflate"))]
fn inflate_raw(_compressed: &[u8], _expected_size: usize) -> Result<Vec<u8>, String> {
    Err("ZIP: deflate (method 8) not supported in this build (compile with --features deflate)".to_string())
}

// ---------- Minimal XML helpers ----------

#[derive(Debug, Clone)]
pub struct XmlNode {
    pub name: String,
    pub attrs: BTreeMap<String, String>,
    pub children: Vec<XmlNode>,
    pub text: String,
}

impl XmlNode {
    pub fn new(name: &str) -> Self {
        Self {
            name: name.to_string(),
            attrs: BTreeMap::new(),
            children: Vec::new(),
            text: String::new(),
        }
    }
    pub fn attr(&self, key: &str) -> Option<&String> {
        if let Some(v) = self.attrs.get(key) {
            return Some(v);
        }
        // case-insensitive / local-name fallback
        let lower = key.to_lowercase();
        for (k, v) in self.attrs.iter() {
            if k.to_lowercase() == lower {
                return Some(v);
            }
            if let Some(pos) = k.find(':') {
                if k[pos + 1..].to_lowercase() == lower {
                    return Some(v);
                }
            }
        }
        None
    }
    pub fn local_name(&self) -> &str {
        if let Some(pos) = self.name.find(':') {
            &self.name[pos + 1..]
        } else {
            &self.name
        }
    }
    pub fn text_content(&self) -> String {
        let mut s = self.text.clone();
        for c in self.children.iter() {
            s.push_str(&c.text_content());
        }
        s
    }
    pub fn children_by_local(&self, local: &str) -> Vec<&XmlNode> {
        self.children.iter().filter(|c| c.local_name() == local).collect()
    }
    pub fn first_by_local(&self, local: &str) -> Option<&XmlNode> {
        if self.local_name() == local {
            return Some(self);
        }
        for c in self.children.iter() {
            if c.local_name() == local {
                return Some(c);
            }
            if let Some(found) = c.first_by_local(local) {
                return Some(found);
            }
        }
        None
    }
    pub fn all_by_local(&self, local: &str) -> Vec<&XmlNode> {
        let mut out = Vec::new();
        fn walk<'a>(node: &'a XmlNode, local: &str, out: &mut Vec<&'a XmlNode>) {
            for c in node.children.iter() {
                if c.local_name() == local {
                    out.push(c);
                }
                walk(c, local, out);
            }
        }
        walk(self, local, &mut out);
        out
    }
}

fn decode_xml_entities(s: &str) -> String {
    let mut out = s.to_string();
    out = out.replace("&lt;", "<");
    out = out.replace("&gt;", ">");
    out = out.replace("&quot;", "\"");
    out = out.replace("&apos;", "'");
    out = out.replace("&amp;", "&"); // must be last
    // numeric entities
    let mut result = String::with_capacity(out.len());
    let chars: Vec<char> = out.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '&' && i + 2 < chars.len() && chars[i + 1] == '#' {
            let mut j = i + 2;
            let hex = j < chars.len() && (chars[j] == 'x' || chars[j] == 'X');
            if hex { j += 1; }
            let start = j;
            while j < chars.len() && chars[j] != ';' { j += 1; }
            if j < chars.len() && j > start {
                let num_str: String = chars[start..j].iter().collect();
                let code = if hex {
                    u32::from_str_radix(&num_str, 16).ok()
                } else {
                    num_str.parse::<u32>().ok()
                };
                if let Some(cp) = code {
                    if let Some(ch) = char::from_u32(cp) {
                        result.push(ch);
                        i = j + 1;
                        continue;
                    }
                }
            }
        }
        result.push(chars[i]);
        i += 1;
    }
    result
}

pub fn parse_xml(input: &str) -> Result<XmlNode, String> {
    let s = input.trim_start_matches('\u{feff}');
    let bytes = s.as_bytes();
    let mut root = XmlNode::new("#document");
    let mut stack: Vec<XmlNode> = vec![root];
    let mut i: usize = 0;

    while i < bytes.len() {
        if bytes[i] != b'<' {
            // text
            let start = i;
            while i < bytes.len() && bytes[i] != b'<' { i += 1; }
            let text = &s[start..i];
            if !text.is_empty() {
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(&decode_xml_entities(text));
                }
            }
            continue;
        }
        // tag
        if s[i..].starts_with("<!--") {
            if let Some(end) = s[i+4..].find("-->") {
                i = i + 4 + end + 3;
            } else {
                i = bytes.len();
            }
            continue;
        }
        if s[i..].starts_with("<![CDATA[") {
            if let Some(end) = s[i+9..].find("]]>") {
                let content = &s[i+9..i+9+end];
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(content);
                }
                i = i + 9 + end + 3;
            } else {
                let content = &s[i+9..];
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(content);
                }
                i = bytes.len();
            }
            continue;
        }
        if s[i..].starts_with("<?") || s[i..].starts_with("<!") {
            if let Some(end) = s[i+2..].find('>') {
                i = i + 2 + end + 1;
            } else {
                i = bytes.len();
            }
            continue;
        }
        if s[i..].starts_with("</") {
            let end = s[i+2..].find('>').map(|p| i + 2 + p).unwrap_or(bytes.len());
            let tag_name = s[i+2..end].trim();
            let local = if let Some(pos) = tag_name.rfind(':') { &tag_name[pos+1..] } else { tag_name };
            // Find matching open element and close it.
            let mut match_idx: Option<usize> = None;
            for k in (1..stack.len()).rev() {
                if stack[k].local_name() == local {
                    match_idx = Some(k);
                    break;
                }
            }
            if let Some(mi) = match_idx {
                while stack.len() > mi {
                    let node = stack.pop().unwrap();
                    if let Some(parent) = stack.last_mut() {
                        parent.children.push(node);
                    }
                }
            }
            // If no match found, ignore the stray close tag.
            i = if end < bytes.len() { end + 1 } else { bytes.len() };
            continue;
        }
        // start or self-closing tag
        let mut end = i + 1;
        let mut quote: Option<u8> = None;
        while end < bytes.len() {
            let ch = bytes[end];
            if let Some(q) = quote {
                if ch == q { quote = None; }
                end += 1;
                continue;
            }
            if ch == b'"' || ch == b'\'' {
                quote = Some(ch);
                end += 1;
                continue;
            }
            if ch == b'>' { break; }
            end += 1;
        }
        if end >= bytes.len() { break; }
        let raw = &s[i+1..end];
        let self_closing = raw.trim_end().ends_with('/');
        let raw_trimmed = if self_closing {
            let t = raw.trim_end();
            &t[..t.len()-1]
        } else {
            raw
        }.trim();
        if raw_trimmed.is_empty() {
            i = end + 1;
            continue;
        }
        // parse tag name and attrs
        let mut parts = raw_trimmed.splitn(2, char::is_whitespace);
        let tag_name = parts.next().unwrap_or("");
        let attr_str = parts.next().unwrap_or("");
        let local = if let Some(pos) = tag_name.rfind(':') { &tag_name[pos+1..] } else { tag_name }.to_string();
        let mut node = XmlNode::new(&local);
        node.name = tag_name.to_string();

        // parse attributes
        let mut attrs: BTreeMap<String, String> = BTreeMap::new();
        let attr_bytes = attr_str.as_bytes();
        let mut ai: usize = 0;
        while ai < attr_bytes.len() {
            // skip whitespace
            while ai < attr_bytes.len() && attr_bytes[ai].is_ascii_whitespace() { ai += 1; }
            if ai >= attr_bytes.len() { break; }
            // read name
            let name_start = ai;
            while ai < attr_bytes.len() && attr_bytes[ai] != b'=' && !attr_bytes[ai].is_ascii_whitespace() { ai += 1; }
            let name = &attr_str[name_start..ai];
            if name.is_empty() { ai += 1; continue; }
            while ai < attr_bytes.len() && attr_bytes[ai].is_ascii_whitespace() { ai += 1; }
            let mut value = String::new();
            if ai < attr_bytes.len() && attr_bytes[ai] == b'=' {
                ai += 1;
                while ai < attr_bytes.len() && attr_bytes[ai].is_ascii_whitespace() { ai += 1; }
                if ai < attr_bytes.len() && (attr_bytes[ai] == b'"' || attr_bytes[ai] == b'\'') {
                    let q = attr_bytes[ai];
                    ai += 1;
                    let vstart = ai;
                    while ai < attr_bytes.len() && attr_bytes[ai] != q { ai += 1; }
                    value = decode_xml_entities(&attr_str[vstart..ai]);
                    if ai < attr_bytes.len() { ai += 1; }
                } else {
                    let vstart = ai;
                    while ai < attr_bytes.len() && !attr_bytes[ai].is_ascii_whitespace() { ai += 1; }
                    value = decode_xml_entities(&attr_str[vstart..ai]);
                }
            }
            attrs.insert(name.to_string(), value.clone());
            // also store local name
            if let Some(pos) = name.find(':') {
                let local_attr = &name[pos+1..];
                attrs.insert(local_attr.to_string(), value);
            }
        }
        node.attrs = attrs;

        if self_closing {
            if let Some(parent) = stack.last_mut() {
                parent.children.push(node);
            }
        } else {
            stack.push(node);
        }
        i = end + 1;
    }

    // close remaining
    while stack.len() > 1 {
        let node = stack.pop().unwrap();
        if let Some(parent) = stack.last_mut() {
            parent.children.push(node);
        }
    }

    Ok(stack.pop().unwrap_or_else(|| XmlNode::new("#document")))
}

// ---------- Path helpers ----------

pub fn resolve_path(base_path: &str, relative: &str) -> String {
    if relative.is_empty() {
        return base_path.to_string();
    }
    let rel = relative.split('#').next().unwrap_or(relative);
    if rel.is_empty() {
        return base_path.to_string();
    }
    // Absolute URL-ish
    if rel.contains("://") {
        return rel.to_string();
    }
    if rel.starts_with('/') {
        return rel[1..].to_string();
    }
    let base_dir = if let Some(pos) = base_path.rfind('/') {
        &base_path[..pos + 1]
    } else {
        ""
    };
    let mut stack: Vec<&str> = base_dir.split('/').filter(|s| !s.is_empty()).collect();
    for part in rel.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            if !stack.is_empty() {
                stack.pop();
            }
            continue;
        }
        stack.push(part);
    }
    stack.join("/")
}

// ---------- Container / OPF / NCX / NAV ----------

pub fn parse_container(xml: &str) -> Result<String, String> {
    let doc = parse_xml(xml)?;
    let rootfile = doc.first_by_local("rootfile").ok_or("container.xml: no rootfile element found")?;
    let full_path = rootfile.attr("full-path").ok_or("container.xml: rootfile missing full-path")?;
    Ok(full_path.clone())
}

#[derive(Debug, Clone)]
pub struct ManifestItem {
    pub id: String,
    pub href: String,
    pub media_type: String,
    pub properties: String,
    pub resolved_href: String,
}

#[derive(Debug, Clone)]
pub struct Opf {
    pub metadata: EpubMetadata,
    pub manifest: Vec<ManifestItem>,
    pub spine: Vec<SpineItem>,
    pub toc_id: String,
    pub nav_href: Option<String>,
    pub opf_path: String,
}

pub fn parse_opf(xml: &str, opf_path: &str) -> Result<Opf, String> {
    let doc = parse_xml(xml)?;
    let metadata_el = doc.first_by_local("metadata");
    let manifest_el = doc.first_by_local("manifest");
    let spine_el = doc.first_by_local("spine");

    let mut metadata = EpubMetadata {
        title: String::new(),
        creator: String::new(),
        language: String::new(),
        identifier: String::new(),
    };

    if let Some(meta) = metadata_el {
        let titles = meta.all_by_local("title");
        let creators = meta.all_by_local("creator");
        let languages = meta.all_by_local("language");
        let identifiers = meta.all_by_local("identifier");
        if let Some(t) = titles.first() { metadata.title = t.text_content().trim().to_string(); }
        if let Some(t) = creators.first() { metadata.creator = t.text_content().trim().to_string(); }
        if let Some(t) = languages.first() { metadata.language = t.text_content().trim().to_string(); }
        if let Some(t) = identifiers.first() { metadata.identifier = t.text_content().trim().to_string(); }
    }

    let mut manifest: Vec<ManifestItem> = Vec::new();
    let mut manifest_by_id: BTreeMap<String, ManifestItem> = BTreeMap::new();
    if let Some(manifest_el) = manifest_el {
        for item in manifest_el.children_by_local("item") {
            let id = item.attr("id").cloned().unwrap_or_default();
            let href = item.attr("href").cloned().unwrap_or_default();
            let media_type = item.attr("media-type").cloned().unwrap_or_default();
            let properties = item.attr("properties").cloned().unwrap_or_default();
            let resolved_href = resolve_path(opf_path, &href);
            let mi = ManifestItem { id: id.clone(), href, media_type, properties, resolved_href };
            if !id.is_empty() {
                manifest_by_id.insert(id.clone(), mi.clone());
            }
            manifest.push(mi);
        }
    }

    let mut spine: Vec<SpineItem> = Vec::new();
    let mut toc_id = String::new();
    if let Some(spine_el) = spine_el {
        toc_id = spine_el.attr("toc").cloned().unwrap_or_default();
        for itemref in spine_el.children_by_local("itemref") {
            let idref = itemref.attr("idref").cloned().unwrap_or_default();
            let linear = itemref.attr("linear").cloned().unwrap_or_else(|| "yes".to_string());
            let href = manifest_by_id.get(&idref).map(|m| m.resolved_href.clone()).unwrap_or_default();
            spine.push(SpineItem { idref, href, linear });
        }
    }

    // NAV item (EPUB3): properties contains "nav"
    let mut nav_href: Option<String> = None;
    for m in manifest.iter() {
        let props: Vec<&str> = m.properties.split_whitespace().collect();
        if props.iter().any(|p| *p == "nav") {
            nav_href = Some(m.resolved_href.clone());
            break;
        }
    }

    Ok(Opf { metadata, manifest, spine, toc_id, nav_href, opf_path: opf_path.to_string() })
}

pub fn parse_ncx(xml: &str) -> Result<Vec<TocItem>, String> {
    let doc = parse_xml(xml)?;
    let nav_map = doc.first_by_local("navMap").ok_or("NCX: no navMap found")?;
    Ok(parse_nav_points(nav_map))
}

fn parse_nav_points(container: &XmlNode) -> Vec<TocItem> {
    let mut out = Vec::new();
    for pt in container.children_by_local("navPoint") {
        let label_el = pt.first_by_local("navLabel").or_else(|| pt.first_by_local("label"));
        let label = if let Some(label_el) = label_el {
            if let Some(text_el) = label_el.first_by_local("text") {
                text_el.text_content().trim().to_string()
            } else {
                label_el.text_content().trim().to_string()
            }
        } else {
            String::new()
        };
        let content_el = pt.children_by_local("content").into_iter().next().or_else(|| pt.first_by_local("content"));
        let src = content_el.and_then(|c| c.attr("src")).cloned().unwrap_or_default();
        let children = parse_nav_points(pt);
        out.push(TocItem { label, src, children });
    }
    out
}

pub fn parse_nav(xml: &str) -> Result<Vec<TocItem>, String> {
    let doc = parse_xml(xml)?;
    let navs = doc.all_by_local("nav");
    let mut toc_nav: Option<&XmlNode> = None;
    for nav in navs.iter() {
        let type_attr = nav.attr("type").cloned().unwrap_or_default();
        let tokens: Vec<&str> = type_attr.split_whitespace().collect();
        if tokens.iter().any(|t| *t == "toc") {
            toc_nav = Some(nav);
            break;
        }
    }
    if toc_nav.is_none() {
        // fallback: first nav
        let navs2 = doc.all_by_local("nav");
        if !navs2.is_empty() {
            // we need to return from the collected list; just recompute
        }
    }
    // Simpler: re-find
    let navs = doc.all_by_local("nav");
    let mut toc_nav: Option<&XmlNode> = None;
    for nav in navs.iter() {
        let type_attr = nav.attr("type").cloned().unwrap_or_default();
        let tokens: Vec<&str> = type_attr.split_whitespace().collect();
        if tokens.iter().any(|t| *t == "toc") {
            toc_nav = Some(*nav);
            break;
        }
    }
    if toc_nav.is_none() {
        toc_nav = navs.first().copied();
    }
    let toc_nav = match toc_nav {
        Some(n) => n,
        None => return Ok(Vec::new()),
    };
    let ol = toc_nav.children_by_local("ol").into_iter().next().or_else(|| toc_nav.first_by_local("ol"));
    let ol = match ol {
        Some(o) => o,
        None => return Ok(Vec::new()),
    };
    Ok(parse_nav_ol(ol))
}

fn parse_nav_ol(ol: &XmlNode) -> Vec<TocItem> {
    let mut out = Vec::new();
    for li in ol.children_by_local("li") {
        let a = li.children_by_local("a").into_iter().next();
        let span = li.children_by_local("span").into_iter().next();
        let (label, src) = if let Some(a) = a {
            (a.text_content().trim().to_string(), a.attr("href").cloned().unwrap_or_default())
        } else if let Some(span) = span {
            (span.text_content().trim().to_string(), String::new())
        } else {
            (li.text.trim().to_string(), String::new())
        };
        let nested_ol = li.children_by_local("ol").into_iter().next();
        let children = if let Some(nol) = nested_ol { parse_nav_ol(nol) } else { Vec::new() };
        out.push(TocItem { label, src, children });
    }
    out
}

fn normalize_toc_hrefs(items: &[TocItem], base_path: &str) -> Vec<TocItem> {
    items.iter().map(|item| {
        let src = item.src.clone();
        let (path_part, frag) = if let Some(pos) = src.find('#') {
            (&src[..pos], &src[pos..])
        } else {
            (src.as_str(), "")
        };
        let resolved = if path_part.is_empty() {
            src.clone()
        } else {
            format!("{}{}", resolve_path(base_path, path_part), frag)
        };
        TocItem {
            label: item.label.clone(),
            src: resolved,
            children: normalize_toc_hrefs(&item.children, base_path),
        }
    }).collect()
}

// ---------- CFI ----------

pub fn generate_cfi(cfi: &Cfi) -> String {
    let spine_step = 2 * cfi.spine_index + 2;
    let mut steps = String::new();
    for s in cfi.element_steps.iter() {
        steps.push('/');
        steps.push_str(&s.to_string());
    }
    format!("/6/{}[{}]!{}:{}", spine_step, cfi.idref, steps, cfi.char_offset)
}

pub fn parse_cfi(cfi: &str) -> Result<Cfi, String> {
    let raw = cfi.trim();
    // /6/{spineStep}[{idref}]!/{elementSteps}:{charOffset}
    // Simple manual parse.
    if !raw.starts_with("/6/") {
        return Err(format!("Invalid FOLIO-CFI: {}", raw));
    }
    let rest = &raw[3..]; // after "/6/"
    let bracket_open = rest.find('[').ok_or_else(|| format!("Invalid FOLIO-CFI: {}", raw))?;
    let bracket_close = rest.find(']').ok_or_else(|| format!("Invalid FOLIO-CFI: {}", raw))?;
    let spine_step: usize = rest[..bracket_open].parse().map_err(|_| format!("Invalid FOLIO-CFI spine step: {}", raw))?;
    let idref = rest[bracket_open + 1..bracket_close].to_string();
    let after_bracket = &rest[bracket_close + 1..];
    if !after_bracket.starts_with('!') {
        return Err(format!("Invalid FOLIO-CFI (missing !): {}", raw));
    }
    let path_and_offset = &after_bracket[1..];
    let colon = path_and_offset.rfind(':').ok_or_else(|| format!("Invalid FOLIO-CFI (missing :offset): {}", raw))?;
    let path_str = &path_and_offset[..colon];
    let char_offset: usize = path_and_offset[colon + 1..].parse().map_err(|_| format!("Invalid FOLIO-CFI char offset: {}", raw))?;

    let mut element_steps: Vec<usize> = Vec::new();
    if !path_str.is_empty() {
        for part in path_str.split('/') {
            if part.is_empty() { continue; }
            let n: usize = part.parse().map_err(|_| format!("Invalid FOLIO-CFI step: {}", part))?;
            element_steps.push(n);
        }
    }

    if spine_step < 2 || spine_step % 2 != 0 {
        return Err(format!("Invalid FOLIO-CFI spine step: {}", spine_step));
    }
    let spine_index = (spine_step - 2) / 2;

    Ok(Cfi { spine_index, idref, element_steps, char_offset })
}

pub fn round_trip_cfi(cfi: &str) -> Result<String, String> {
    let parsed = parse_cfi(cfi)?;
    Ok(generate_cfi(&parsed))
}

pub fn cfi_to_json(cfi: &Cfi) -> String {
    let mut steps = String::from("[");
    for (i, s) in cfi.element_steps.iter().enumerate() {
        if i > 0 { steps.push(','); }
        steps.push_str(&s.to_string());
    }
    steps.push(']');
    format!(
        "{{\"spineIndex\":{},\"idref\":\"{}\",\"elementSteps\":{},\"charOffset\":{}}}",
        cfi.spine_index,
        cfi.idref.replace('\\', "\\\\").replace('"', "\\\""),
        steps,
        cfi.char_offset
    )
}

// ---------- Main EPUB parse ----------

pub fn parse_epub(bytes: &[u8]) -> Result<ParsedEpub, String> {
    let entries = parse_zip(bytes)?;
    let mut warnings: Vec<String> = Vec::new();

    // Validate mimetype
    match entries.get("mimetype") {
        Some(mt) => {
            let value = String::from_utf8_lossy(mt).trim().to_string();
            if value != "application/epub+zip" {
                warnings.push(format!("EPUB: mimetype is \"{}\", expected \"application/epub+zip\"", value));
            }
        }
        None => warnings.push("EPUB: missing mimetype entry".to_string()),
    }

    let container_bytes = entries.get("META-INF/container.xml").ok_or("EPUB: META-INF/container.xml not found")?;
    let container_xml = String::from_utf8_lossy(container_bytes).to_string();
    let opf_path = parse_container(&container_xml)?;

    let opf_bytes = entries.get(&opf_path).ok_or_else(|| format!("EPUB: OPF not found at {}", opf_path))?;
    let opf_xml = String::from_utf8_lossy(opf_bytes).to_string();
    let opf = parse_opf(&opf_xml, &opf_path)?;

    // TOC: prefer NAV, fall back to NCX.
    let mut toc: Vec<TocItem> = Vec::new();
    let mut toc_source = "none".to_string();

    if let Some(nav_href) = &opf.nav_href {
        if let Some(nav_bytes) = entries.get(nav_href) {
            let nav_xml = String::from_utf8_lossy(nav_bytes).to_string();
            match parse_nav(&nav_xml) {
                Ok(items) => {
                    toc = normalize_toc_hrefs(&items, nav_href);
                    toc_source = "nav".to_string();
                }
                Err(e) => warnings.push(format!("EPUB: NAV parse failed ({}), falling back to NCX", e)),
            }
        }
    }

    if toc.is_empty() {
        // Try NCX
        let mut ncx_href: Option<String> = None;
        if !opf.toc_id.is_empty() {
            for m in opf.manifest.iter() {
                if m.id == opf.toc_id {
                    ncx_href = Some(m.resolved_href.clone());
                    break;
                }
            }
        }
        if ncx_href.is_none() {
            for m in opf.manifest.iter() {
                if m.media_type == "application/x-dtbncx+xml" || m.href.ends_with(".ncx") {
                    ncx_href = Some(m.resolved_href.clone());
                    break;
                }
            }
        }
        if let Some(ncx_href) = ncx_href {
            if let Some(ncx_bytes) = entries.get(&ncx_href) {
                let ncx_xml = String::from_utf8_lossy(ncx_bytes).to_string();
                match parse_ncx(&ncx_xml) {
                    Ok(items) => {
                        toc = normalize_toc_hrefs(&items, &ncx_href);
                        toc_source = "ncx".to_string();
                    }
                    Err(e) => warnings.push(format!("EPUB: NCX parse failed ({})", e)),
                }
            }
        }
    }

    Ok(ParsedEpub {
        metadata: opf.metadata,
        spine: opf.spine,
        toc,
        toc_source,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn load_fixture(name: &str) -> Vec<u8> {
        // When running tests from rust-folio/, ../go_folio/testdata/golden_vectors.json
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("go_folio")
            .join("testdata")
            .join("golden_vectors.json");
        let data = std::fs::read_to_string(&path).expect("read golden vectors");
        // tiny manual extraction to avoid serde dependency
        let key = format!("\"{}\": \"", name);
        let start = data.find(&key).expect("fixture key not found") + key.len();
        let rest = &data[start..];
        let end = rest.find('"').expect("end quote");
        let b64 = &rest[..end];
        base64_decode(b64)
    }

    fn base64_decode(input: &str) -> Vec<u8> {
        // minimal base64 decoder for tests (standard alphabet)
        let chars: Vec<u8> = input.bytes().filter(|b| !b" \n\r\t".contains(b)).collect();
        let mut out: Vec<u8> = Vec::new();
        let mut buf: u32 = 0;
        let mut bits: u32 = 0;
        for &c in chars.iter() {
            let val: u32 = match c {
                b'A'..=b'Z' => (c - b'A') as u32,
                b'a'..=b'z' => (c - b'a' + 26) as u32,
                b'0'..=b'9' => (c - b'0' + 52) as u32,
                b'+' => 62,
                b'/' => 63,
                b'=' => {
                    // padding
                    break;
                }
                _ => continue,
            };
            buf = (buf << 6) | val;
            bits += 6;
            if bits >= 8 {
                bits -= 8;
                out.push(((buf >> bits) & 0xff) as u8);
                buf &= (1 << bits) - 1;
            }
        }
        out
    }

    #[test]
    fn test_cfi_round_trip() {
        let cfi = "/6/4[c2]!/4/2/1:14";
        let parsed = parse_cfi(cfi).expect("parse");
        assert_eq!(parsed.spine_index, 1);
        assert_eq!(parsed.idref, "c2");
        assert_eq!(parsed.element_steps, vec![4, 2, 1]);
        assert_eq!(parsed.char_offset, 14);
        let rt = round_trip_cfi(cfi).expect("round trip");
        assert_eq!(rt, cfi);
        let generated = generate_cfi(&parsed);
        assert_eq!(generated, cfi);
    }

    #[test]
    fn test_epub_ncx_fixture() {
        let bytes = load_fixture("ncxFixtureBase64");
        let book = parse_epub(&bytes).expect("parse epub");
        assert_eq!(book.metadata.title, "The Golden Book");
        assert_eq!(book.metadata.creator, "FolioTide Test");
        assert_eq!(book.metadata.language, "en");
        assert_eq!(book.metadata.identifier, "urn:uuid:foliotide-golden-001");
        let spine_ids: Vec<String> = book.spine.iter().map(|s| s.idref.clone()).collect();
        assert_eq!(spine_ids, vec!["c1", "c2", "c3"]);
        assert_eq!(book.toc_source, "ncx");
        assert_eq!(book.toc.len(), 3);
        assert_eq!(book.toc[0].label, "Chapter 1");
        assert_eq!(book.toc[0].src, "OEBPS/ch1.xhtml");
        assert_eq!(book.toc[0].children.len(), 0);
        assert_eq!(book.toc[1].label, "Chapter 2");
        assert_eq!(book.toc[1].children.len(), 1);
        assert_eq!(book.toc[1].children[0].label, "Section 2.1");
        assert_eq!(book.toc[1].children[0].src, "OEBPS/ch2.xhtml#s1");
        assert_eq!(book.toc[2].label, "Chapter 3");
    }

    #[test]
    fn test_epub_nav_fixture() {
        let bytes = load_fixture("navFixtureBase64");
        let book = parse_epub(&bytes).expect("parse epub");
        assert_eq!(book.metadata.title, "The Golden Book");
        let spine_ids: Vec<String> = book.spine.iter().map(|s| s.idref.clone()).collect();
        assert_eq!(spine_ids, vec!["c1", "c2", "c3"]);
        assert_eq!(book.toc_source, "nav");
        assert_eq!(book.toc.len(), 3);
        assert_eq!(book.toc[0].label, "Chapter 1");
        assert_eq!(book.toc[0].src, "OEBPS/ch1.xhtml");
        assert_eq!(book.toc[1].label, "Chapter 2");
        assert_eq!(book.toc[1].children.len(), 1);
        assert_eq!(book.toc[1].children[0].label, "Section 2.1");
        assert_eq!(book.toc[1].children[0].src, "OEBPS/ch2.xhtml#s1");
        assert_eq!(book.toc[2].label, "Chapter 3");
    }
}
