#version 300 es
precision highp float;

out vec4 fragColor;

uniform vec2 u_resolution;
uniform float u_time;
uniform vec2 u_focusCenter;   // normalized center of the active sentence
uniform vec2 u_focusSize;     // normalized half-size (radius) of the focus pool
uniform int u_theme;          // 0 dark, 1 daylight, 2 night lamp
uniform float u_intensity;    // 0..1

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

void main() {
  vec2 uv = gl_FragCoord.xy / u_resolution.xy;
  float aspect = u_resolution.x / max(u_resolution.y, 1.0);

  // Breathing pulse.
  float breath = 1.0 + 0.035 * sin(u_time * 1.2) + 0.015 * sin(u_time * 2.1);

  // Elliptical distance from focus center.
  vec2 d = uv - u_focusCenter;
  d.x *= aspect;
  vec2 r = max(u_focusSize * breath, vec2(0.001));
  r.x *= aspect;
  float dist = length(d / r);

  // Soft spotlight falloff.
  float spotlight = 1.0 - smoothstep(0.55, 1.6, dist);

  // Warm inner glow.
  float warmCore = exp(-dist * dist * 1.4);

  // Subtle noise so the darkness feels alive, not flat.
  float n = noise(uv * 120.0 + u_time * 0.05) * 0.04;

  vec3 warm;
  vec3 dim;
  if (u_theme == 1) {
    warm = vec3(1.0, 0.98, 0.94);
    dim  = vec3(0.78, 0.76, 0.72);
  } else if (u_theme == 2) {
    warm = vec3(0.32, 0.16, 0.06); // amber lamp
    dim  = vec3(0.05, 0.02, 0.01);
  } else {
    warm = vec3(0.22, 0.20, 0.18);
    dim  = vec3(0.03, 0.03, 0.035);
  }

  vec3 col = mix(dim, warm, spotlight);
  col += warm * warmCore * 0.18;
  col += (n - 0.02);

  // Top/bottom extra falloff to keep margins dark.
  float edgeY = smoothstep(0.0, 0.12, uv.y) * smoothstep(1.0, 0.88, uv.y);
  col *= mix(0.75, 1.0, edgeY);

  float alpha = mix(0.25, 0.72, (1.0 - spotlight)) * u_intensity;
  // In the spotlight center we want mostly transparent so text is readable.
  alpha = clamp(alpha * (1.0 - warmCore * 0.55), 0.0, 0.88);

  fragColor = vec4(clamp(col, 0.0, 1.0), alpha);
}
