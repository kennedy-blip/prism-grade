package go_folio

import (
	"math"
	"regexp"
	"strings"
	"unicode/utf8"
)

// RsvpRow is one RSVP display token.
type RsvpRow struct {
	Word    string  `json:"word"`
	Orp     int     `json:"orp"`
	DwellMs float64 `json:"dwellMs"`
}

// RsvpPlanRow includes paragraph-final metadata.
type RsvpPlanRow struct {
	Word          string  `json:"word"`
	Orp           int     `json:"orp"`
	DwellMs       float64 `json:"dwellMs"`
	ParagraphFinal bool   `json:"paragraphFinal"`
}

var (
	reSentenceFinal = regexp.MustCompile(`[.!?]['")\]]*$`)
	reClauseFinal   = regexp.MustCompile(`[,;:\x{2014}]['")\]]*$`)
	reNumericStrip  = regexp.MustCompile(`^[^0-9-]+|[^0-9%.,]+$`)
	reNumericToken  = regexp.MustCompile(`^-?\d[\d,.:/%]*$`)
)

// OrpIndex returns the 0-based ORP (Optimal Recognition Point) index for a word.
// Buckets: len 0-1 → 0 · 2-5 → 1 · 6-9 → 2 · 10-13 → 3 · >13 → 4 (clamp to len-1).
func OrpIndex(word string) int {
	length := utf8.RuneCountInString(word)
	if length <= 0 {
		return 0
	}
	var orp int
	switch {
	case length <= 1:
		orp = 0
	case length <= 5:
		orp = 1
	case length <= 9:
		orp = 2
	case length <= 13:
		orp = 3
	default:
		orp = 4
	}
	if orp > length-1 {
		orp = length - 1
	}
	return orp
}

// SplitOrp splits a word into left/pivot/right around the ORP.
func SplitOrp(word string) (left, pivot, right string, orp int) {
	runes := []rune(word)
	if len(runes) == 0 {
		return "", "", "", 0
	}
	orp = OrpIndex(word)
	return string(runes[:orp]), string(runes[orp : orp+1]), string(runes[orp+1:]), orp
}

func isSentenceFinal(word string) bool {
	return reSentenceFinal.MatchString(word)
}

func isClauseFinal(word string) bool {
	return reClauseFinal.MatchString(word)
}

func isNumericToken(word string) bool {
	stripped := reNumericStrip.ReplaceAllString(word, "")
	if stripped == "" {
		return false
	}
	return reNumericToken.MatchString(stripped)
}

func roundMs(value float64) float64 {
	rounded := math.Round(value*10000) / 10000
	if math.Abs(rounded-math.Round(rounded)) < 1e-9 {
		return math.Round(rounded)
	}
	return rounded
}

// DwellMs computes dwell time in milliseconds for a word at the given WPM.
// Factors: sentence-final (. ! ?) ×1.4 · clause-final (, ; : —) ×1.2
// numeric token ×1.25 · paragraph-final ×1.6
// length bonus +5% per char beyond 8 (cap +50%). Total clamp ≤ ×2.5.
func DwellMs(word string, wpm float64, paragraphFinal bool) float64 {
	base := 60000.0 / wpm
	factor := 1.0

	if isSentenceFinal(word) {
		factor *= 1.4
	}
	if isClauseFinal(word) {
		factor *= 1.2
	}
	if isNumericToken(word) {
		factor *= 1.25
	}
	if paragraphFinal {
		factor *= 1.6
	}

	length := utf8.RuneCountInString(word)
	if length > 8 {
		extra := length - 8
		if extra > 10 {
			extra = 10
		}
		factor *= 1.0 + 0.05*float64(extra)
	}

	if factor > 2.5 {
		factor = 2.5
	}

	return roundMs(base * factor)
}

// TokenizeRsvp splits text into RSVP tokens, preserving paragraph boundaries.
func TokenizeRsvp(text string) []RsvpPlanRow {
	normalized := strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
	// Split on one or more newlines.
	paraRe := regexp.MustCompile(`\n+`)
	parts := paraRe.Split(normalized, -1)
	var paragraphs []string
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p != "" {
			paragraphs = append(paragraphs, p)
		}
	}
	var tokens []RsvpPlanRow
	for _, para := range paragraphs {
		words := strings.Fields(para)
		for i, w := range words {
			tokens = append(tokens, RsvpPlanRow{
				Word:          w,
				Orp:           OrpIndex(w),
				DwellMs:       DwellMs(w, 0, false), // placeholder; filled by RsvpPlan
				ParagraphFinal: i == len(words)-1,
			})
		}
	}
	return tokens
}

// RsvpPlan builds a full RSVP plan for a text at the given WPM.
func RsvpPlan(text string, wpm float64) []RsvpPlanRow {
	normalized := strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n")
	paraRe := regexp.MustCompile(`\n+`)
	parts := paraRe.Split(normalized, -1)
	var paragraphs []string
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p != "" {
			paragraphs = append(paragraphs, p)
		}
	}
	var rows []RsvpPlanRow
	for _, para := range paragraphs {
		words := strings.Fields(para)
		for i, w := range words {
			paraFinal := i == len(words)-1
			rows = append(rows, RsvpPlanRow{
				Word:          w,
				Orp:           OrpIndex(w),
				DwellMs:       DwellMs(w, wpm, paraFinal),
				ParagraphFinal: paraFinal,
			})
		}
	}
	return rows
}

// RsvpGoldenRows returns the golden vector rows (no paragraph-final context).
func RsvpGoldenRows(sentence string, wpm float64) []RsvpRow {
	words := strings.Fields(sentence)
	out := make([]RsvpRow, 0, len(words))
	for _, w := range words {
		out = append(out, RsvpRow{
			Word:    w,
			Orp:     OrpIndex(w),
			DwellMs: DwellMs(w, wpm, false),
		})
	}
	return out
}
