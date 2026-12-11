package go_folio

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type Golden struct {
	Rsvp struct {
		Sentence     string    `json:"sentence"`
		Wpm          float64   `json:"wpm"`
		ExpectedRows []RsvpRow `json:"expectedRows"`
	} `json:"rsvp"`
	Pace struct {
		Buckets         []float64 `json:"buckets"`
		RemainingWords  int       `json:"remainingWords"`
		AvgDailyMinutes float64   `json:"avgDailyMinutes"`
		Now             string    `json:"now"`
		Expected        struct {
			Ema                  float64 `json:"ema"`
			Slope                float64 `json:"slope"`
			SessionWpm           float64 `json:"sessionWpm"`
			MinutesLeft          float64 `json:"minutesLeft"`
			MinutesLeftFormatted string  `json:"minutesLeftFormatted"`
			DaysLeft             int     `json:"daysLeft"`
			FinishDate           string  `json:"finishDate"`
		} `json:"expected"`
		Tolerances struct {
			Ema         float64 `json:"ema"`
			Slope       float64 `json:"slope"`
			SessionWpm  float64 `json:"sessionWpm"`
			MinutesLeft float64 `json:"minutesLeft"`
		} `json:"tolerances"`
	} `json:"pace"`
	Search struct {
		Chapters     []SearchChapter `json:"chapters"`
		Query        string          `json:"query"`
		MaxResults   int             `json:"maxResults"`
		ContextChars int             `json:"contextChars"`
		Expected     []SearchResult  `json:"expected"`
	} `json:"search"`
}

func loadGolden(t *testing.T) Golden {
	t.Helper()
	p := filepath.Join("testdata", "golden_vectors.json")
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatalf("read golden vectors: %v", err)
	}
	var g Golden
	if err := json.Unmarshal(b, &g); err != nil {
		t.Fatalf("unmarshal golden vectors: %v", err)
	}
	return g
}

func approx(t *testing.T, name string, got, want, tol float64) {
	t.Helper()
	diff := math.Abs(got - want)
	if diff > tol {
		t.Fatalf("%s: got=%v want=%v diff=%v tol=%v", name, got, want, diff, tol)
	}
}

func TestRsvpGolden(t *testing.T) {
	g := loadGolden(t)
	rows := RsvpGoldenRows(g.Rsvp.Sentence, g.Rsvp.Wpm)
	if len(rows) != len(g.Rsvp.ExpectedRows) {
		t.Fatalf("row count: got %d want %d", len(rows), len(g.Rsvp.ExpectedRows))
	}
	for i, want := range g.Rsvp.ExpectedRows {
		got := rows[i]
		if got.Word != want.Word || got.Orp != want.Orp || got.DwellMs != want.DwellMs {
			t.Fatalf("row %d: got %+v want %+v", i, got, want)
		}
	}
}

func TestPaceGolden(t *testing.T) {
	g := loadGolden(t)
	stats := SessionStats(g.Pace.Buckets)
	tol := g.Pace.Tolerances
	approx(t, "ema", stats.Ema, g.Pace.Expected.Ema, tol.Ema)
	approx(t, "slope", stats.Slope, g.Pace.Expected.Slope, tol.Slope)
	approx(t, "sessionWpm", stats.SessionWpm, g.Pace.Expected.SessionWpm, tol.SessionWpm)

	mins := MinutesLeft(g.Pace.RemainingWords, stats.SessionWpm)
	approx(t, "minutesLeft", mins, g.Pace.Expected.MinutesLeft, tol.MinutesLeft)

	formatted := FormatMinutes(mins)
	if formatted != g.Pace.Expected.MinutesLeftFormatted {
		t.Fatalf("minutesLeftFormatted: got %q want %q", formatted, g.Pace.Expected.MinutesLeftFormatted)
	}

	now, err := time.Parse(time.RFC3339, g.Pace.Now)
	if err != nil {
		t.Fatalf("parse now: %v", err)
	}
	pred := FinishPrediction(g.Pace.RemainingWords, stats.SessionWpm, g.Pace.AvgDailyMinutes, now)
	if pred.DaysLeft != g.Pace.Expected.DaysLeft {
		t.Fatalf("daysLeft: got %d want %d", pred.DaysLeft, g.Pace.Expected.DaysLeft)
	}
	if pred.FinishDate != g.Pace.Expected.FinishDate {
		t.Fatalf("finishDate: got %s want %s", pred.FinishDate, g.Pace.Expected.FinishDate)
	}
}

func TestSearchGolden(t *testing.T) {
	g := loadGolden(t)
	got := SearchBook(g.Search.Chapters, g.Search.Query, g.Search.MaxResults, g.Search.ContextChars)
	if len(got) != len(g.Search.Expected) {
		t.Fatalf("result count: got %d want %d", len(got), len(g.Search.Expected))
	}
	for i, want := range g.Search.Expected {
		if got[i] != want {
			t.Fatalf("result %d:\n got  %+v\n want %+v", i, got[i], want)
		}
	}
}
