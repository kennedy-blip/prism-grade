/// layout.rs — Deterministic pagination model (Rust mirror of src/engines/paginate.js).
///
/// ADV table: 95 entries (ASCII 32-126), units/1000 em.
/// Word-index-based pages so parity is font-independent.

pub const ADV: [u16; 95] = [
    250, // 32 space
    278, // 33 !
    355, // 34 "
    556, // 35 #
    556, // 36 $
    889, // 37 %
    667, // 38 &
    191, // 39 '
    333, // 40 (
    333, // 41 )
    389, // 42 *
    584, // 43 +
    278, // 44 ,
    333, // 45 -
    278, // 46 .
    278, // 47 /
    556, // 48 0
    556, // 49 1
    556, // 50 2
    556, // 51 3
    556, // 52 4
    556, // 53 5
    556, // 54 6
    556, // 55 7
    556, // 56 8
    556, // 57 9
    278, // 58 :
    278, // 59 ;
    584, // 60 <
    584, // 61 =
    584, // 62 >
    556, // 63 ?
    1015, // 64 @
    667, // 65 A
    667, // 66 B
    722, // 67 C
    722, // 68 D
    667, // 69 E
    611, // 70 F
    778, // 71 G
    722, // 72 H
    278, // 73 I
    500, // 74 J
    667, // 75 K
    556, // 76 L
    833, // 77 M
    722, // 78 N
    778, // 79 O
    667, // 80 P
    778, // 81 Q
    722, // 82 R
    667, // 83 S
    611, // 84 T
    722, // 85 U
    667, // 86 V
    944, // 87 W
    667, // 88 X
    667, // 89 Y
    611, // 90 Z
    278, // 91 [
    278, // 92 \
    278, // 93 ]
    469, // 94 ^
    556, // 95 _
    333, // 96 `
    556, // 97 a
    556, // 98 b
    500, // 99 c
    556, // 100 d
    556, // 101 e
    278, // 102 f
    556, // 103 g
    556, // 104 h
    222, // 105 i
    222, // 106 j
    500, // 107 k
    222, // 108 l
    833, // 109 m
    556, // 110 n
    556, // 111 o
    556, // 112 p
    556, // 113 q
    333, // 114 r
    500, // 115 s
    278, // 116 t
    556, // 117 u
    500, // 118 v
    722, // 119 w
    500, // 120 x
    500, // 121 y
    500, // 122 z
    334, // 123 {
    260, // 124 |
    334, // 125 }
    584, // 126 ~
];

/// FNV-1a 32-bit checksum over ADV values encoded as uint16 little-endian.
/// Returns lowercase 8-char hex string.
pub fn adv_checksum_hex() -> String {
    let mut hash: u32 = 0x811c9dc5;
    for &v in ADV.iter() {
        let lo = (v & 0xff) as u8;
        let hi = ((v >> 8) & 0xff) as u8;
        hash ^= lo as u32;
        hash = hash.wrapping_mul(0x01000193);
        hash ^= hi as u32;
        hash = hash.wrapping_mul(0x01000193);
    }
    format!("{:08x}", hash)
}

fn is_combining_mark(cp: u32) -> bool {
    (cp >= 0x0300 && cp <= 0x036f)
        || (cp >= 0x1ab0 && cp <= 0x1aff)
        || (cp >= 0x1dc0 && cp <= 0x1dff)
        || (cp >= 0x20d0 && cp <= 0x20ff)
        || (cp >= 0xfe20 && cp <= 0xfe2f)
}

fn is_east_asian_wide(cp: u32) -> bool {
    (cp >= 0x1100 && cp <= 0x115f)
        || (cp >= 0x2e80 && cp <= 0x9fff)
        || (cp >= 0xac00 && cp <= 0xd7a3)
        || (cp >= 0xf900 && cp <= 0xfaff)
        || (cp >= 0xfe10 && cp <= 0xfe1f)
        || (cp >= 0xfe30 && cp <= 0xfe6f)
        || (cp >= 0xff00 && cp <= 0xff60)
        || (cp >= 0xffe0 && cp <= 0xffe6)
        || (cp >= 0x20000 && cp <= 0x2fffd)
        || (cp >= 0x30000 && cp <= 0x3fffd)
}

pub fn char_advance(cp: u32) -> u16 {
    if cp >= 32 && cp <= 126 {
        return ADV[(cp - 32) as usize];
    }
    if is_combining_mark(cp) {
        return 0;
    }
    if is_east_asian_wide(cp) {
        return 1000;
    }
    600
}

pub fn word_width(word: &str, font_size: f64) -> f64 {
    let mut sum: u32 = 0;
    for ch in word.chars() {
        sum += char_advance(ch as u32) as u32;
    }
    (sum as f64) * font_size / 1000.0
}

fn space_width(font_size: f64) -> f64 {
    (ADV[0] as f64) * font_size / 1000.0
}

#[derive(Debug, Clone)]
pub struct LayoutConfig {
    pub w: f64,
    pub h: f64,
    pub font_size: f64,
    pub line_height: f64,
    pub margin_top: f64,
    pub margin_right: f64,
    pub margin_bottom: f64,
    pub margin_left: f64,
}

#[derive(Debug, Clone)]
pub struct PageRange {
    pub first: usize,
    pub last: usize,
}

#[derive(Debug, Clone)]
pub struct LayoutResult {
    pub pages: Vec<PageRange>,
    pub page_count: usize,
    pub word_count: usize,
    pub lines_per_page: usize,
    pub checksum: String,
}

#[derive(Debug, Clone)]
struct LineInfo {
    word_indices: Vec<usize>,
    para: usize,
    is_para_end: bool,
}

#[derive(Debug, Clone)]
struct Tokenized {
    words: Vec<String>,
    para_of: Vec<usize>,
}

fn tokenize(text: &str) -> Tokenized {
    let mut words: Vec<String> = Vec::new();
    let mut para_of: Vec<usize> = Vec::new();
    let mut para: usize = 0;

    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    let blocks: Vec<&str> = normalized.split('\n').collect();
    for block in blocks.iter() {
        let trimmed = block.trim();
        if trimmed.is_empty() {
            if !words.is_empty() && para_of[words.len() - 1] == para {
                para += 1;
            }
            continue;
        }
        for w in trimmed.split_whitespace() {
            if !w.is_empty() {
                words.push(w.to_string());
                para_of.push(para);
            }
        }
        para += 1;
    }

    // Normalize para_of to contiguous.
    if !words.is_empty() {
        let mut remap: std::collections::BTreeMap<usize, usize> = std::collections::BTreeMap::new();
        let mut next: usize = 0;
        for i in 0..para_of.len() {
            let p = para_of[i];
            if !remap.contains_key(&p) {
                remap.insert(p, next);
                next += 1;
            }
            para_of[i] = *remap.get(&p).unwrap();
        }
    }

    Tokenized { words, para_of }
}

fn build_lines(words: &[String], para_of: &[usize], max_width: f64, font_size: f64) -> Vec<LineInfo> {
    let mut lines: Vec<LineInfo> = Vec::new();
    let sw = space_width(font_size);
    let mut i: usize = 0;
    while i < words.len() {
        let para = para_of[i];
        let mut j = i;
        while j < words.len() && para_of[j] == para {
            j += 1;
        }
        let mut k = i;
        while k < j {
            let mut line_words: Vec<usize> = Vec::new();
            let mut line_w: f64 = 0.0;
            while k < j {
                let ww = word_width(&words[k], font_size);
                let added = if line_words.is_empty() { ww } else { sw + ww };
                if !line_words.is_empty() && line_w + added > max_width {
                    break;
                }
                // Even if a single word exceeds maxWidth, place it.
                line_words.push(k);
                line_w += added;
                k += 1;
            }
            let is_para_end = k == j;
            lines.push(LineInfo {
                word_indices: line_words,
                para,
                is_para_end,
            });
        }
        i = j;
    }
    lines
}

fn paginate_lines(lines: &[LineInfo], page_capacity: usize) -> Vec<PageRange> {
    if lines.is_empty() {
        return Vec::new();
    }
    let page_capacity = if page_capacity == 0 { 1 } else { page_capacity };

    // Build initial breaks at every pageCapacity.
    let mut breaks: Vec<usize> = Vec::new();
    let mut i = page_capacity;
    while i < lines.len() {
        breaks.push(i);
        i += page_capacity;
    }

    // Adjust breaks for widow/orphan control.
    let mut changed = true;
    let mut guard = 0;
    while changed && guard < 20 {
        changed = false;
        guard += 1;
        let mut bi: usize = 0;
        while bi < breaks.len() {
            let b = breaks[bi];
            let prev_start = if bi == 0 { 0 } else { breaks[bi - 1] };
            let next_end = if bi + 1 < breaks.len() { breaks[bi + 1] } else { lines.len() };

            if b < lines.len() {
                let line_b = &lines[b];
                // Widow: last line of a paragraph is alone at top of next page.
                let b_is_last_of_para = line_b.is_para_end;
                let b_is_alone_on_next_page = b_is_last_of_para
                    && (b + 1 >= next_end || lines[b + 1].para != line_b.para);
                if b_is_alone_on_next_page {
                    let prev_page_line_count = b - prev_start;
                    if prev_page_line_count >= 3 { // prev loses 1, leaves >= 2
                        breaks[bi] = b - 1;
                        changed = true;
                        bi += 1;
                        continue;
                    }
                }

                // Orphan: first line of a paragraph is alone at bottom of previous page.
                let prev_line = &lines[b - 1];
                let prev_is_first_of_para_on_prev_page =
                    (b - 1 == prev_start) || (lines[b - 2].para != prev_line.para);
                let next_continues_same_para = line_b.para == prev_line.para;
                if prev_is_first_of_para_on_prev_page && next_continues_same_para {
                    let prev_page_line_count = b - prev_start;
                    if prev_page_line_count >= 3 {
                        breaks[bi] = b - 1;
                        changed = true;
                        bi += 1;
                        continue;
                    }
                    let next_page_line_count = next_end - b;
                    if b + 1 < next_end && next_page_line_count >= 3 {
                        breaks[bi] = b + 1;
                        changed = true;
                        bi += 1;
                        continue;
                    }
                }
            }
            bi += 1;
        }
    }

    // Build pages from breaks.
    let mut pages: Vec<PageRange> = Vec::new();
    let mut starts: Vec<usize> = Vec::with_capacity(breaks.len() + 1);
    starts.push(0);
    starts.extend_from_slice(&breaks);

    for idx in 0..starts.len() {
        let start = starts[idx];
        let end = if idx + 1 < starts.len() { starts[idx + 1] } else { lines.len() };
        if start >= end {
            continue;
        }
        let mut first_word_idx: usize = usize::MAX;
        let mut last_word_idx: usize = 0;
        let mut has_any = false;
        for li in start..end {
            let wl = &lines[li].word_indices;
            if wl.is_empty() {
                continue;
            }
            let fw = wl[0];
            let lw = wl[wl.len() - 1];
            if fw < first_word_idx {
                first_word_idx = fw;
            }
            if lw > last_word_idx {
                last_word_idx = lw;
            }
            has_any = true;
        }
        if has_any {
            pages.push(PageRange {
                first: first_word_idx,
                last: last_word_idx,
            });
        }
    }
    pages
}

pub fn paginate(text: &str, config: &LayoutConfig) -> LayoutResult {
    let max_width = config.w - config.margin_left - config.margin_right;
    let line_box = config.font_size * config.line_height;
    let content_height = config.h - config.margin_top - config.margin_bottom;
    let mut lines_per_page = (content_height / line_box).floor() as i64;
    if lines_per_page < 1 {
        lines_per_page = 1;
    }
    let lines_per_page = lines_per_page as usize;

    let tokenized = tokenize(text);
    if tokenized.words.is_empty() {
        return LayoutResult {
            pages: Vec::new(),
            page_count: 0,
            word_count: 0,
            lines_per_page,
            checksum: adv_checksum_hex(),
        };
    }

    let lines = build_lines(&tokenized.words, &tokenized.para_of, max_width, config.font_size);
    let pages = paginate_lines(&lines, lines_per_page);
    let page_count = pages.len();
    let word_count = tokenized.words.len();

    LayoutResult {
        pages,
        page_count,
        word_count,
        lines_per_page,
        checksum: adv_checksum_hex(),
    }
}

pub fn result_to_json(result: &LayoutResult) -> String {
    // Manual JSON to avoid serde dependency.
    let mut pages_json = String::from("[");
    for (i, p) in result.pages.iter().enumerate() {
        if i > 0 {
            pages_json.push(',');
        }
        pages_json.push_str(&format!("[{},{}]", p.first, p.last));
    }
    pages_json.push(']');
    format!(
        "{{\"checksum\":\"{}\",\"wordCount\":{},\"pageCount\":{},\"linesPerPage\":{},\"pages\":{}}}",
        result.checksum, result.word_count, result.page_count, result.lines_per_page, pages_json
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_adv_checksum() {
        assert_eq!(adv_checksum_hex(), "27d6e354");
    }

    #[test]
    fn test_golden_layout() {
        let text = "The morning light came through the narrow window and settled on the worn wooden table where a small book lay open beside a cup of cold tea. She had been reading since dawn, following the slow river of sentences across the page, and now the chapter was nearly done. Every line felt like a step along a road she had never walked before, yet somehow remembered.\n\nOutside, the street was waking in its ordinary way. A cart rolled over stone, a door closed, someone called a name that echoed once and faded. None of it reached her. The story held her in its quiet grip, the kind that does not shout but simply refuses to let go. She turned the page and the room seemed to turn with it.\n\nReading, she thought, was not an escape but a kind of arrival. You arrived at another life, another weather, another set of choices. You carried nothing with you except attention, and attention turned out to be enough. The words did their work patiently, building a world from marks on paper, and the world stood.\n\nBy noon the light had moved to the floor. She marked her place with a ribbon and closed the book, not because she wanted to stop but because she wanted the rest of it to last. There is a particular pleasure in knowing a good story is waiting. It makes the hours ahead feel generous, as if time itself had agreed to slow down.\n\nIn the afternoon she returned to it, as one returns to a conversation left mid sentence. The characters were where she had left them, suspended in their moment, and they resumed at once when her eyes found the line. That was the strange courtesy of books. They waited without complaint, holding every detail intact, ready to breathe again the moment someone cared to look.\n\nShe read about a coastal town where the fishermen mended nets by hand and the children learned the names of the wind. The author wrote with a calm precision that made even ordinary things feel exact and bright. A loaf of bread, a cracked blue bowl, the sound of boots on wet boards, each detail carried weight because it had been chosen.\n\nThere was a chapter about loss that moved so quietly she did not notice she had stopped breathing until the sentence ended. Grief in the book was not a storm but a change in the weather, something that altered the light and stayed. She sat with it for a moment, grateful that a story could tell the truth without raising its voice.\n\nLater she thought about why some pages stay with us and others vanish. Perhaps the ones that stay are the ones that find something we already knew but had never said. The book becomes a mirror, not of the face but of the inner life, and what we recognize there is ourselves, rendered in someone else's words.\n\nEvening came, and with it the small rituals of closing the day. She made tea, turned on a lamp, and read the final pages slowly, as if slowness could delay the ending. When the last sentence arrived she let it sit. The room was the same room, but she was not quite the same person who had opened the cover that morning.\n\nShe placed the book on the shelf beside the others and stood for a while, looking at the row of spines. Each one was a door she had walked through. Some doors led to places she visited once. Others had become part of how she saw";
        let cfg = LayoutConfig {
            w: 320.0,
            h: 480.0,
            font_size: 16.0,
            line_height: 1.4,
            margin_top: 24.0,
            margin_right: 24.0,
            margin_bottom: 24.0,
            margin_left: 24.0,
        };
        let r = paginate(text, &cfg);
        assert_eq!(r.checksum, "27d6e354");
        assert_eq!(r.word_count, 600);
        assert_eq!(r.page_count, 5);
        assert_eq!(r.lines_per_page, 19);
        let expected: Vec<(usize, usize)> = vec![(0,116),(117,237),(238,358),(359,482),(483,599)];
        assert_eq!(r.pages.len(), expected.len());
        for (i, p) in r.pages.iter().enumerate() {
            assert_eq!((p.first, p.last), expected[i], "page {}", i);
        }
    }
}
