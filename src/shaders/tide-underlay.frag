#version 300 es
precision highp float;

out vec4 fragColor;

uniform vec2 u_resolution;
uniform float u_time;
uniform float u_wpm;       // current reading WPM (0 = idle)
uniform float u_hour;      // local hour 0..24
uniform vec2 u_light;      // normalized light/specular position
uniform int u_theme;       // 0=Dark Obsidian, 1=Daylight Frost, 2=Night Lamp, 3=Eco (unused)
uniform float u_grain;     // grain amount

// --- noise helpers ---

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(a, b, u.x) + (c - a) * u.y * (1.0 - u.x) + (d - b) * u.x * u.y;
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = m * p * 2.0;
    a *= 0.55;
  }
  return v;
}

// Time-of-day palette.
// dawn amber -> noon cool -> dusk violet -> night deep
vec3 timePalette(float hour) {
  vec3 dawn   = vec3(0.95, 0.72, 0.45);
  vec3 noon   = vec3(0.62, 0.78, 0.92);
  vec3 dusk   = vec3(0.72, 0.52, 0.88);
  vec3 night  = vec3(0.28, 0.32, 0.52);

  // Smooth blend across the day.
  float t = clamp(hour / 24.0, 0.0, 1.0);
  vec3 col;
  if (t < 0.25) {
    col = mix(night, dawn, smoothstep(0.0, 0.25, t));
  } else if (t < 0.5) {
    col = mix(dawn, noon, smoothstep(0.25, 0.5, t));
  } else if (t < 0.75) {
    col = mix(noon, dusk, smoothstep(0.5, 0.75, t));
  } else {
    col = mix(dusk, night, smoothstep(0.75, 1.0, t));
  }
  return col;
}

vec3 themeBase(int theme) {
  if (theme == 1) return vec3(0.96, 0.95, 0.93); // Daylight Frost
  if (theme == 2) return vec3(0.16, 0.07, 0.02); // Night Lamp (dark red base)
  return vec3(0.08, 0.075, 0.07);                 // Dark Obsidian
}

vec3 themeAccent(int theme, vec3 tod) {
  if (theme == 1) return mix(vec3(0.75, 0.82, 0.90), tod, 0.35);
  if (theme == 2) return vec3(1.0, 0.36, 0.0); // #FF5B00-ish amber/red
  return mix(vec3(0.88, 0.76, 0.55), tod, 0.25);
}

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  vec2 p = uv;
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);
  p.x *= aspect;

  // Telemetry-reactive flow speed: follows reading WPM (still when idle).
  float wpmNorm = clamp(u_wpm / 600.0, 0.0, 1.0);
  float speed = 0.015 + 0.085 * wpmNorm;
  float t = u_time * speed;

  vec3 base = themeBase(u_theme);
  vec3 tod = timePalette(u_hour);
  vec3 accent = themeAccent(u_theme, tod);

  // Slow paper-grain field.
  float grainField = fbm(p * 3.5 + vec2(t * 0.4, -t * 0.25));
  float fineGrain = noise(p * 180.0 + u_time * 0.02);

  // Page-edge ribbons drifting like turning leaves.
  // A few layered ribbon bands with domain-warped coordinates.
  vec2 q = p;
  q += 0.12 * vec2(
    fbm(p * 2.0 + vec2(t * 0.6, t * 0.1)),
    fbm(p * 2.0 + vec2(-t * 0.2, t * 0.5))
  );

  float ribbon1 = sin((q.x * 2.2 + q.y * 0.8 + t * 1.6) * 3.14159);
  ribbon1 = smoothstep(0.72, 0.98, ribbon1) * 0.22;

  float ribbon2 = sin((q.x * -1.4 + q.y * 1.6 - t * 1.1 + 1.7) * 3.14159);
  ribbon2 = smoothstep(0.78, 0.99, ribbon2) * 0.16;

  float ribbon3 = sin((q.x * 0.9 - q.y * 1.9 + t * 0.9 + 0.4) * 3.14159);
  ribbon3 = smoothstep(0.82, 0.995, ribbon3) * 0.12;

  // Edge glow / vignette bias so ribbons feel like page edges.
  float edge = smoothstep(0.0, 0.35, uv.x) * smoothstep(1.0, 0.65, uv.x);
  float edgeY = smoothstep(0.0, 0.25, uv.y) * smoothstep(1.0, 0.75, uv.y);
  float edgeMask = 1.0 - edge * edgeY;
  float ribbons = (ribbon1 + ribbon2 + ribbon3) * (0.55 + 0.45 * edgeMask);

  // Soft light pool following u_light (specular tracking).
  float lightDist = distance(uv, u_light);
  float lightPool = exp(-lightDist * 3.2) * 0.18;

  // Compose.
  vec3 col = base;
  col += (grainField - 0.5) * 0.06;
  col += accent * ribbons;
  col += accent * lightPool * (0.6 + 0.4 * wpmNorm);

  // Subtle paper texture lift for daylight, darker grain for dark themes.
  float grainMix = (fineGrain - 0.5) * (u_theme == 1 ? 0.03 : 0.025);
  col += grainMix;

  // Night lamp warmth bias.
  if (u_theme == 2) {
    col = mix(col, col * vec3(1.2, 0.72, 0.45), 0.18);
  }

  // Vignette.
  float vig = smoothstep(1.1, 0.2, distance(uv, vec2(0.5)));
  col *= mix(0.82, 1.0, vig);

  // Clamp.
  col = clamp(col, 0.0, 1.0);

  fragColor = vec4(col, 1.0);
}
