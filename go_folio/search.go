package go_folio

import (
	"regexp"
	"strings"
)

const (
	SearchMaxResults  = 100
	SearchContextChars = 60
)

// SearchResult is one in-book search hit.
type SearchResult struct {
	SpineIndex int    `json:"spineIndex"`
	Href       string `json:"href"`
	Title      string `json:"title"`
	Offset     int    `json:"offset"`
	Length     int    `json:"length"`
	Snippet    string `json:"snippet"`
}

// SearchChapter is the input chapter shape.
type SearchChapter struct {
	Href  string `json:"href"`
	Title string `json:"title"`
	Text  string `json:"text"`
}

var wsCollapse = regexp.MustCompile(`\s+`)

func collapseWhitespace(s string) string {
	return wsCollapse.ReplaceAllString(s, " ")
}

// MakeSnippet builds a context snippet around [offset, offset+length) in text.
func MakeSnippet(text string, offset, length, contextChars int) string {
	start := offset - contextChars
	if start < 0 {
		start = 0
	}
	end := offset + length + contextChars
	if end > len(text) {
		end = len(text)
	}
	// Slice by byte index (ASCII-safe; matches JS for golden vector).
	prefix := text[start:offset]
	match := text[offset : offset+length]
	suffix := text[offset+length : end]

	prefix = collapseWhitespace(prefix)
	match = collapseWhitespace(match)
	suffix = collapseWhitespace(suffix)

	leftEllipsis := ""
	if start > 0 {
		leftEllipsis = "…"
	}
	rightEllipsis := ""
	if end < len(text) {
		rightEllipsis = "…"
	}
	return leftEllipsis + prefix + match + suffix + rightEllipsis
}

// SearchBook performs a case-folded in-book term scan.
// Returns ≤ maxResults results ordered by spine then offset.
func SearchBook(chapters []SearchChapter, query string, maxResults, contextChars int) []SearchResult {
	if maxResults <= 0 {
		maxResults = SearchMaxResults
	}
	if contextChars <= 0 {
		contextChars = SearchContextChars
	}
	q := strings.ToLower(query)
	if q == "" {
		return []SearchResult{}
	}

	results := []SearchResult{}
	for spineIndex, ch := range chapters {
		text := ch.Text
		hay := strings.ToLower(text)
		from := 0
		for from <= len(hay)-len(q) {
			idx := strings.Index(hay[from:], q)
			if idx == -1 {
				break
			}
			abs := from + idx
			results = append(results, SearchResult{
				SpineIndex: spineIndex,
				Href:       ch.Href,
				Title:      ch.Title,
				Offset:     abs,
				Length:     len(q),
				Snippet:    MakeSnippet(text, abs, len(q), contextChars),
			})
			if len(results) >= maxResults {
				return results
			}
			from = abs + 1 // advance by 1 to allow overlapping matches (deterministic)
		}
	}
	return results
}
