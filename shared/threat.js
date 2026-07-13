const DEFAULT_NEAR_RADIUS = 120;
const DEFAULT_AUDIBLE_RADIUS = 720;
const MAX_EDGE_WIDTH = 36;
const MAX_EDGE_VIEWPORT_RATIO = 0.045;
const MAX_OPACITY = 0.3;
const THREAT_INTENSITY_STEPS = Object.freeze([0, 0.2, 0.4, 0.6, 0.8, 1]);

function clamp(value, minimum = 0, maximum = 1) {
  return Math.min(maximum, Math.max(minimum, value));
}

export function quantizeThreatIntensity(intensity) {
  const normalizedIntensity = clamp(Number.isFinite(intensity) ? intensity : 0);
  const stepIndex = Math.round(normalizedIntensity * (THREAT_INTENSITY_STEPS.length - 1));
  return THREAT_INTENSITY_STEPS[stepIndex];
}

export function computeThreatIntensity({
  distance,
  moving,
  occlusion = 1,
  nearRadius = DEFAULT_NEAR_RADIUS,
  audibleRadius = DEFAULT_AUDIBLE_RADIUS,
} = {}) {
  if (!moving || !Number.isFinite(distance)) return 0;

  const safeNearRadius = Math.max(0, nearRadius);
  const safeAudibleRadius = Math.max(safeNearRadius, audibleRadius);
  const range = safeAudibleRadius - safeNearRadius;
  const proximity = range === 0
    ? Number(distance <= safeNearRadius)
    : clamp((safeAudibleRadius - distance) / range);
  const smoothstep = proximity * proximity * (3 - (2 * proximity));

  return clamp(smoothstep * clamp(occlusion));
}

export function getThreatVisuals(
  intensity,
  { width = 0, height = 0, reducedMotion = false } = {},
) {
  const normalizedIntensity = clamp(Number.isFinite(intensity) ? intensity : 0);
  const shortViewportEdge = Math.max(0, Math.min(width, height));
  const maximumEdgeWidth = Math.min(
    MAX_EDGE_WIDTH,
    shortViewportEdge * MAX_EDGE_VIEWPORT_RATIO,
  );

  if (normalizedIntensity === 0 || maximumEdgeWidth === 0) {
    return {
      intensity: normalizedIntensity,
      edgeWidth: 0,
      opacity: 0,
      animated: false,
    };
  }

  const minimumEdgeWidth = Math.min(4, maximumEdgeWidth);

  return {
    intensity: normalizedIntensity,
    edgeWidth: minimumEdgeWidth
      + ((maximumEdgeWidth - minimumEdgeWidth) * normalizedIntensity),
    opacity: Math.min(
      MAX_OPACITY,
      0.06 + ((MAX_OPACITY - 0.06) * normalizedIntensity),
    ),
    animated: !reducedMotion,
  };
}

export function createFootstepEvent({
  sequence,
  serverTick,
  distance,
  moving,
  gait = 'walk',
  occlusion = 1,
  nearRadius = DEFAULT_NEAR_RADIUS,
  audibleRadius = DEFAULT_AUDIBLE_RADIUS,
} = {}) {
  const intensity = quantizeThreatIntensity(computeThreatIntensity({
    distance,
    moving,
    occlusion,
    nearRadius,
    audibleRadius,
  }));

  return {
    type: 'teacher-step',
    sequence,
    serverTick,
    gait,
    audio: { intensity },
    visual: { intensity },
  };
}
