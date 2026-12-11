package handler

import (
	"encoding/base64"
	"encoding/json"
	"math"
	"net/http"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// FolioTide Vercel serverless handler.
// Routes (via vercel.json rewrites):
//   /api/parity  -> parity check (RSVP + Pace + Search golden vectors)
//   /api/share   -> FOLIO-TIDE://v1: share pack resolve/decode
func Handler(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	endpoint := r.URL.Query().Get("endpoint")
	path := r.URL.Path
	switch {
	case endpoint == "parity" || strings.HasSuffix(path, "/parity"):
		handleParity(w, r)
	case endpoint == "share" || strings.HasSuffix(path, "/share"):
		handleShare(w, r)
	default:
		writeJSON(w, http.StatusOK, map[string]any{
			"service": "foliotide-api",
			"version": "1.0.0-build.58",
			"endpoints": []string{
				"/api/parity",
				"/api/share",
			},
		})
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// ---------- Parity ----------

type rsvpRow struct {
	Word    string  `json:"word"`
	Orp     int     `json:"orp"`
	DwellMs float64 `json:"dwellMs"`
}

type paceReport struct {
	Buckets              []float64 `json:"buckets"`
	Ema                  float64   `json:"ema"`
	Slope                float64   `json:"slope"`
	SessionWpm           float64   `json:"sessionWpm"`
	RemainingWords       int       `json:"remainingWords"`
	MinutesLeft          float64   `json:"minutesLeft"`
	MinutesLeftFormatted string    `json:"minutesLeftFormatted"`
	AvgDailyMinutes      float64   `json:"avgDailyMinutes"`
	DaysLeft             int       `json:"daysLeft"`
	FinishDate           string    `json:"finishDate"`
}

type searchChapter struct {
	Href  string `json:"href"`
	Title string `json:"title"`
	Text  string `json:"text"`
}

type searchResult struct {
	SpineIndex int    `json:"spineIndex"`
	Href       string `json:"href"`
	Title      string `json:"title"`
	Offset     int    `json:"offset"`
	Length     int    `json:"length"`
	Snippet    string `json:"snippet"`
}

func handleParity(w http.ResponseWriter, r *http.Request) {
	// RSVP golden
	sentence := "The quick brown fox jumps over reading. deliberately 2025"
	wpm := 300.0
	rows := rsvpGoldenRows(sentence, wpm)

	// Pace golden
	buckets := []float64{180, 200, 190, 220, 210, 230}
	now, _ := time.Parse(time.RFC3339, "2025-01-06T20:00:00Z")
	pace := paceReportFull(buckets, 48000, 45, now)

	// Search golden
	chapters := []searchChapter{
		{Href: "chapter1.xhtml", Title: "Chapter 1", Text: "The morning light came through the narrow window. She opened the book."},
		{Href: "chapter2.xhtml", Title: "Chapter 2", Text: "By noon the light had moved. The shelf was not a collection."},
	}
	search := searchBook(chapters, "the", 100, 60)

	writeJSON(w, http.StatusOK, map[string]any{
		"service": "foliotide-api",
		"version": "1.0.0-build.58",
		"ok":      true,
		"rsvp": map[string]any{
			"sentence": sentence,
			"wpm":      wpm,
			"rows":     rows,
		},
		"pace":   pace,
		"search": search,
	})
}

// ---------- Share (FOLIO-TIDE://v1:) ----------

func handleShare(w http.ResponseWriter, r *http.Request) {
	code := r.URL.Query().Get("code")
	if code == "" && r.Method == http.MethodPost {
		var body struct {
			Code string `json:"code"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err == nil {
			code = body.Code
		}
	}
	if code == "" {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": "missing code"})
		return
	}

	decoded, payload, err := decodeFolioTideCode(code)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]any{"ok": false, "error": err.Error()})
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok":      true,
		"version": "v1",
		"raw":     decoded,
		"payload": payload,
	})
}

func decodeFolioTideCode(code string) (string, any, error) {
	raw := strings.TrimSpace(code)
	const prefix = "FOLIO-TIDE://v1:"
	if !strings.HasPrefix(raw, prefix) {
		return "", nil, errString("invalid FOLIO-TIDE code prefix (expected FOLIO-TIDE://v1:)")
	}
	b64 := strings.TrimPrefix(raw, prefix)
	b64 = strings.ReplaceAll(b64, "-", "+")
	b64 = strings.ReplaceAll(b64, "_", "/")
	switch len(b64) % 4 {
	case 2:
		b64 += "=="
	case 3:
		b64 += "="
	}
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		// try URL encoding
		data, err = base64.RawURLEncoding.DecodeString(strings.TrimPrefix(raw, prefix))
		if err != nil {
			return "", nil, errString("invalid base64url payload")
		}
	}
	var payload any
	if err := json.Unmarshal(data, &payload); err != nil {
		// return as string
		return string(data), string(data), nil
	}
	return string(data), payload, nil
}

type errString string

func (e errString) Error() string { return string(e) }

// ---------- RSVP (mirror) ----------

var (
	reSentenceFinal = regexp.MustCompile(`[.!?]['")\]]*$`)
	reClauseFinal   = regexp.MustCompile(`[,;:\x{2014}]['")\]]*$`)
	reNumericStrip  = regexp.MustCompile(`^[^0-9-]+|[^0-9%.,]+$`)
	reNumericToken  = regexp.MustCompile(`^-?\d[\d,.:/%]*$`)
	wsCollapse      = regexp.MustCompile(`\s+`)
)

func orpIndex(word string) int {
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

func isSentenceFinal(word string) bool { return reSentenceFinal.MatchString(word) }
func isClauseFinal(word string) bool   { return reClauseFinal.MatchString(word) }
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

func dwellMs(word string, wpm float64, paragraphFinal bool) float64 {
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

func rsvpGoldenRows(sentence string, wpm float64) []rsvpRow {
	words := strings.Fields(sentence)
	out := make([]rsvpRow, 0, len(words))
	for _, w := range words {
		out = append(out, rsvpRow{Word: w, Orp: orpIndex(w), DwellMs: dwellMs(w, wpm, false)})
	}
	return out
}

// ---------- Pace (mirror) ----------

func ewma(buckets []float64) float64 {
	if len(buckets) == 0 {
		return 0
	}
	e := buckets[0]
	for i := 1; i < len(buckets); i++ {
		e = 0.25*buckets[i] + 0.75*e
	}
	return e
}

func leastSquaresSlope(values []float64) float64 {
	n := len(values)
	if n < 2 {
		return 0
	}
	var sumX, sumY, sumXY, sumX2 float64
	for i := 0; i < n; i++ {
		x := float64(i)
		y := values[i]
		sumX += x
		sumY += y
		sumXY += x * y
		sumX2 += x * x
	}
	denom := float64(n)*sumX2 - sumX*sumX
	if denom == 0 {
		return 0
	}
	return (float64(n)*sumXY - sumX*sumY) / denom
}

func sessionStats(buckets []float64) (emaVal, slopeVal, sessionWpm float64) {
	if len(buckets) == 0 {
		return 0, 0, 50
	}
	emaVal = ewma(buckets)
	window := buckets
	if len(window) > 6 {
		window = window[len(window)-6:]
	}
	slopeVal = leastSquaresSlope(window)
	sessionWpm = emaVal + 2*slopeVal
	if sessionWpm < 50 {
		sessionWpm = 50
	}
	return
}

func formatMinutes(mins float64) string {
	if math.IsNaN(mins) || math.IsInf(mins, 0) || mins < 0 {
		return "—"
	}
	total := int(math.Round(mins))
	h := total / 60
	m := total % 60
	if h <= 0 {
		return itoa(m) + " min"
	}
	if m == 0 {
		return itoa(h) + " h"
	}
	return itoa(h) + " h " + itoa(m) + " min"
}

func itoa(n int) string {
	if n == 0 {
		return "0"
	}
	neg := n < 0
	if neg {
		n = -n
	}
	var buf [20]byte
	i := len(buf)
	for n > 0 {
		i--
		buf[i] = byte('0' + n%10)
		n /= 10
	}
	if neg {
		i--
		buf[i] = '-'
	}
	return string(buf[i:])
}

func paceReportFull(buckets []float64, remainingWords int, avgDailyMinutes float64, now time.Time) paceReport {
	emaVal, slopeVal, sessionWpm := sessionStats(buckets)
	mins := float64(remainingWords) / sessionWpm
	daily := avgDailyMinutes
	if daily <= 0 {
		daily = 30
	}
	days := int(math.Ceil(mins / daily))
	base := now.UTC()
	finish := time.Date(base.Year(), base.Month(), base.Day()+days, base.Hour(), base.Minute(), 0, 0, time.UTC)
	bcopy := make([]float64, len(buckets))
	copy(bcopy, buckets)
	return paceReport{
		Buckets:              bcopy,
		Ema:                  emaVal,
		Slope:                slopeVal,
		SessionWpm:           sessionWpm,
		RemainingWords:       remainingWords,
		MinutesLeft:          mins,
		MinutesLeftFormatted: formatMinutes(mins),
		AvgDailyMinutes:      avgDailyMinutes,
		DaysLeft:             days,
		FinishDate:           finish.Format("2006-01-02"),
	}
}

// ---------- Search (mirror) ----------

func collapseWhitespace(s string) string { return wsCollapse.ReplaceAllString(s, " ") }

func makeSnippet(text string, offset, length, contextChars int) string {
	start := offset - contextChars
	if start < 0 {
		start = 0
	}
	end := offset + length + contextChars
	if end > len(text) {
		end = len(text)
	}
	prefix := collapseWhitespace(text[start:offset])
	match := collapseWhitespace(text[offset : offset+length])
	suffix := collapseWhitespace(text[offset+length : end])
	left := ""
	if start > 0 {
		left = "…"
	}
	right := ""
	if end < len(text) {
		right = "…"
	}
	return left + prefix + match + suffix + right
}

func searchBook(chapters []searchChapter, query string, maxResults, contextChars int) []searchResult {
	if maxResults <= 0 {
		maxResults = 100
	}
	if contextChars <= 0 {
		contextChars = 60
	}
	q := strings.ToLower(query)
	if q == "" {
		return []searchResult{}
	}
	results := []searchResult{}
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
			results = append(results, searchResult{
				SpineIndex: spineIndex,
				Href:       ch.Href,
				Title:      ch.Title,
				Offset:     abs,
				Length:     len(q),
				Snippet:    makeSnippet(text, abs, len(q), contextChars),
			})
			if len(results) >= maxResults {
				return results
			}
			from = abs + 1
		}
	}
	return results
}
