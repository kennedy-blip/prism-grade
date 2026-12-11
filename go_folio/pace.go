package go_folio

import (
	"math"
	"time"
)

const (
	DefaultAvgDailyMinutes = 30.0
	BucketMinutes          = 5.0
	SlopeWindow            = 6
)

// PaceStats holds the EWMA/slope/sessionWPM result.
type PaceStats struct {
	Ema        float64 `json:"ema"`
	Slope      float64 `json:"slope"`
	SessionWpm float64 `json:"sessionWpm"`
}

// PacePrediction holds finish prediction values.
type PacePrediction struct {
	MinutesLeft float64 `json:"minutesLeft"`
	DaysLeft    int     `json:"daysLeft"`
	FinishDate  string  `json:"finishDate"`
}

// PaceReport is the full pace report.
type PaceReport struct {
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

// Ewma computes EWMA over bucket WPM values.
// ema = 0.25*bucket + 0.75*ema_prev, seeded with the first bucket.
func Ewma(buckets []float64) float64 {
	if len(buckets) == 0 {
		return 0
	}
	ema := buckets[0]
	for i := 1; i < len(buckets); i++ {
		ema = 0.25*buckets[i] + 0.75*ema
	}
	return ema
}

// LeastSquaresSlope computes the least-squares slope over values against indices 0..n-1.
func LeastSquaresSlope(values []float64) float64 {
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

// SessionStats computes ema, slope, and sessionWpm from buckets.
// Slope uses the last SlopeWindow (6) buckets (or all if fewer).
// sessionWpm = max(50, ema + 2*slope).
func SessionStats(buckets []float64) PaceStats {
	if len(buckets) == 0 {
		return PaceStats{Ema: 0, Slope: 0, SessionWpm: 50}
	}
	emaVal := Ewma(buckets)
	window := buckets
	if len(window) > SlopeWindow {
		window = window[len(window)-SlopeWindow:]
	}
	slopeVal := LeastSquaresSlope(window)
	sessionWpm := emaVal + 2*slopeVal
	if sessionWpm < 50 {
		sessionWpm = 50
	}
	return PaceStats{Ema: emaVal, Slope: slopeVal, SessionWpm: sessionWpm}
}

// MinutesLeft returns remainingWords / sessionWpm.
func MinutesLeft(remainingWords int, sessionWpm float64) float64 {
	if sessionWpm <= 0 {
		return math.Inf(1)
	}
	return float64(remainingWords) / sessionWpm
}

// FormatMinutes formats minutes as "X h Y min" or "Y min".
func FormatMinutes(mins float64) string {
	if math.IsNaN(mins) || math.IsInf(mins, 0) || mins < 0 {
		return "—"
	}
	total := int(math.Round(mins))
	h := total / 60
	m := total % 60
	if h <= 0 {
		return formatInt(m) + " min"
	}
	if m == 0 {
		return formatInt(h) + " h"
	}
	return formatInt(h) + " h " + formatInt(m) + " min"
}

func formatInt(n int) string {
	// small helper to avoid fmt import in hot path; values are tiny
	if n == 0 {
		return "0"
	}
	neg := false
	if n < 0 {
		neg = true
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

// FinishPrediction computes the finish date.
// finish-date = now + ceil(minutesLeft / avgDailyMinutes) days.
func FinishPrediction(remainingWords int, sessionWpm float64, avgDailyMinutes float64, now time.Time) PacePrediction {
	mins := MinutesLeft(remainingWords, sessionWpm)
	daily := avgDailyMinutes
	if daily <= 0 {
		daily = DefaultAvgDailyMinutes
	}
	days := int(math.Ceil(mins / daily))
	// UTC date arithmetic for determinism.
	base := now.UTC()
	finish := time.Date(base.Year(), base.Month(), base.Day()+days, base.Hour(), base.Minute(), 0, 0, time.UTC)
	return PacePrediction{
		MinutesLeft: mins,
		DaysLeft:    days,
		FinishDate:  finish.Format("2006-01-02"),
	}
}

// PaceReportFull computes the full pace report.
func PaceReportFull(buckets []float64, remainingWords int, avgDailyMinutes float64, now time.Time) PaceReport {
	stats := SessionStats(buckets)
	pred := FinishPrediction(remainingWords, stats.SessionWpm, avgDailyMinutes, now)
	bcopy := make([]float64, len(buckets))
	copy(bcopy, buckets)
	return PaceReport{
		Buckets:              bcopy,
		Ema:                  stats.Ema,
		Slope:                stats.Slope,
		SessionWpm:           stats.SessionWpm,
		RemainingWords:       remainingWords,
		MinutesLeft:          pred.MinutesLeft,
		MinutesLeftFormatted: FormatMinutes(pred.MinutesLeft),
		AvgDailyMinutes:      avgDailyMinutes,
		DaysLeft:             pred.DaysLeft,
		FinishDate:           pred.FinishDate,
	}
}
