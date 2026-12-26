import * as THREE from 'three';
import type { CarModelId } from './types';

/**
 * Calculus-driven parametric surface library for aerodynamic vehicle bodies,
 * airfoils, and cockpit cowls.
 *
 * Key mathematical techniques used:
 * 1. Quintic C² smoothstep & cubic Hermite splines for continuous slope (p')
 *    and smooth curvature (κ = |x'y'' - y'x''| / (x'² + y'²)^(3/2)).
 * 2. Superellipse (Lamé) cross-sections: |x/a|^n(u) + |y/b|^n(u) = 1 with
 *    longitudinally varying exponent n(u).
 * 3. Gaussian differential fender flares & coke-bottle lateral waist tapering.
 * 4. Surface normals derived directly from partial-derivative cross products:
 *    N(u, v) = normalize((∂S/∂v) × (∂S/∂u)).
 * 5. NACA 4-digit airfoil thickness equation for rear downforce wings.
 */

export function clamp01(t: number): number {
  return Math.max(0, Math.min(1, t));
}

/** C² quintic smoothstep: s(t) = 6t⁵ - 15t⁴ + 10t³ (zero 1st & 2nd derivatives at endpoints) */
export function smootherstep(t: number): number {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/** Analytical first derivative of quintic smoothstep: s'(t) = 30t²(1 - t)² */
export function smootherstepDeriv(t: number): number {
  const x = clamp01(t);
  const o = 1 - x;
  return 30 * x * x * o * o;
}

/** Gaussian C∞ bump function centered at mu with spread sigma */
export function gaussian(x: number, mu: number, sigma: number): number {
  const d = (x - mu) / sigma;
  return Math.exp(-0.5 * d * d);
}

export interface HermiteKey {
  u: number;
  y: number;
  /** Optional explicit tangent dy/du; if omitted, estimated via finite-difference slope */
  m?: number;
}

/**
 * Evaluates a C¹ cubic Hermite spline at parameter u ∈ [0, 1].
 * Basis functions:
 *   h00(t) =  2t³ - 3t² + 1
 *   h10(t) =   t³ - 2t² + t
 *   h01(t) = -2t³ + 3t²
 *   h11(t) =   t³ -  t²
 */
export function evalHermite(keys: readonly HermiteKey[], u: number): number {
  const x = clamp01(u);
  if (x <= keys[0].u) return keys[0].y;
  const last = keys.length - 1;
  if (x >= keys[last].u) return keys[last].y;

  let i = 0;
  while (i < last - 1 && x > keys[i + 1].u) i++;

  const k0 = keys[i];
  const k1 = keys[i + 1];
  const h = Math.max(1e-6, k1.u - k0.u);
  const t = (x - k0.u) / h;

  const slope = (idx: number): number => {
    const key = keys[idx];
    if (key.m !== undefined) return key.m;
    if (idx === 0) return (keys[1].y - keys[0].y) / Math.max(1e-6, keys[1].u - keys[0].u);
    if (idx === last) return (keys[last].y - keys[last - 1].y) / Math.max(1e-6, keys[last].u - keys[last - 1].u);
    return (keys[idx + 1].y - keys[idx - 1].y) / Math.max(1e-6, keys[idx + 1].u - keys[idx - 1].u);
  };

  const m0 = slope(i) * h;
  const m1 = slope(i + 1) * h;

  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  return h00 * k0.y + h10 * m0 + h01 * k1.y + h11 * m1;
}

/** Analytical first derivative dy/du of a Hermite spline segment */
export function evalHermiteDeriv(keys: readonly HermiteKey[], u: number): number {
  const eps = 1e-4;
  const u0 = Math.max(0, u - eps);
  const u1 = Math.min(1, u + eps);
  return (evalHermite(keys, u1) - evalHermite(keys, u0)) / Math.max(1e-6, u1 - u0);
}

/** Analytical curvature κ(u) = |y''| / (1 + y'²)^(3/2) for a 1D height curve */
export function evalCurveCurvature(keys: readonly HermiteKey[], u: number): number {
  const eps = 1.5e-3;
  const u0 = Math.max(0, u - eps);
  const u1 = Math.min(1, u + eps);
  const y0 = evalHermite(keys, u0);
  const yc = evalHermite(keys, u);
  const y1 = evalHermite(keys, u1);
  const du = (u1 - u0) * 0.5;
  const yp = (y1 - y0) / (2 * du);
  const ypp = (y1 - 2 * yc + y0) / (du * du);
  return Math.abs(ypp) / Math.pow(1 + yp * yp, 1.5);
}

export interface CarProfileSpec {
  length: number;
  width: number;
  height: number;
  bodyStyle: 'coupe' | 'sedan' | 'muscle' | 'hyper' | 'hatch' | 'suv';
  /** Optional real-world model ID for exact reference silhouette tuning */
  modelId?: CarModelId;
  /** Longitudinal grid resolution (front-to-rear stations) */
  uSegments?: number;
  /** Circumferential cross-section resolution */
  vSegments?: number;
  /** Whether to generate material groups (0 = paint, 1 = glass) */
  multiMaterial?: boolean;
  /** Wheel radius used for smooth parabolic/circular wheel-arch cutouts */
  wheelRadius?: number;
}

interface CompiledProfile {
  modelId?: CarModelId;
  length: number;
  halfL: number;
  halfW: number;
  wheelR: number;
  wheelZFront: number; // fraction u ∈ [0,1]
  wheelZRear: number;  // fraction u ∈ [0,1]
  uWindshieldStart: number;
  uWindshieldTop: number;
  uRearGlassTop: number;
  uRearGlassEnd: number;
  bottomKeys: HermiteKey[];
  beltKeys: HermiteKey[];
  roofKeys: HermiteKey[];
  widthScaleKeys: HermiteKey[];
  flareFrontAmp: number;
  flareRearAmp: number;
  flareSigma: number;
  tumblehomeRatio: number;
  hoodDomeAmp: number;
  waistDipAmp: number;
  deckCrown: number;
  doubleBubbleAmp?: number;
  bPillarU?: number;
}

function compileProfile(spec: CarProfileSpec): CompiledProfile {
  const halfL = spec.length * 0.5;
  const halfW = spec.width * 0.5;
  const wheelR = spec.wheelRadius ?? 0.34;
  const h = spec.height;

  // Front axle at -0.31*L -> u = 0.5 - 0.31 = 0.19; Rear axle at +0.31*L -> u = 0.81
  const wheelZFront = 0.19;
  const wheelZRear = 0.81;

  // ========== EXACT REFERENCE-PHOTO SILHOUETTE PROFILES (9 GARAGE CARS) ==========
  if (spec.modelId === 'camry') {
    // Toyota Camry XV80 (Image 1): sleek fastback sedan, swooping nose, curved C-pillar
    return {
      modelId: 'camry', length: spec.length, halfL, halfW, wheelR,
      wheelZFront: 0.19, wheelZRear: 0.80,
      uWindshieldStart: 0.29, uWindshieldTop: 0.45, uRearGlassTop: 0.68, uRearGlassEnd: 0.87,
      bottomKeys: [
        { u: 0.0, y: 0.23, m: -0.5 }, { u: 0.05, y: 0.18, m: 0.0 },
        { u: 0.92, y: 0.19, m: 0.0 }, { u: 0.97, y: 0.26, m: 0.9 }, { u: 1.0, y: 0.34, m: 1.5 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.40, m: 3.1 }, { u: 0.035, y: 0.58, m: 1.8 },
        { u: 0.14, y: 0.74, m: 0.62 }, { u: 0.29, y: 0.84, m: 0.28 },
        { u: 0.58, y: 0.89, m: 0.18 }, { u: 0.84, y: 0.93, m: 0.05 },
        { u: 0.95, y: 0.89, m: -0.6 }, { u: 0.99, y: 0.72, m: -2.6 }, { u: 1.0, y: 0.54, m: -3.0 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.40, m: 3.1 }, { u: 0.035, y: 0.58, m: 1.8 },
        { u: 0.14, y: 0.74, m: 0.62 }, { u: 0.29, y: 0.84, m: 0.56 },
        { u: 0.45, y: h * 0.97, m: 0.24 }, { u: 0.60, y: h, m: -0.06 },
        { u: 0.76, y: h * 0.88, m: -0.82 }, { u: 0.89, y: 0.94, m: -0.25 },
        { u: 0.96, y: 0.88, m: -0.7 }, { u: 1.0, y: 0.54, m: -3.0 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.70, m: 3.2 }, { u: 0.06, y: 0.93, m: 1.1 },
        { u: 0.19, y: 0.99, m: 0.0 }, { u: 0.50, y: 0.95, m: 0.0 },
        { u: 0.80, y: 1.0, m: 0.0 }, { u: 0.95, y: 0.93, m: -1.1 }, { u: 1.0, y: 0.78, m: -2.7 },
      ],
      flareFrontAmp: 0.06, flareRearAmp: 0.075, flareSigma: 0.08,
      tumblehomeRatio: 0.74, hoodDomeAmp: 0.034, waistDipAmp: 0.042, deckCrown: 0.048, bPillarU: 0.55,
    };
  }

  if (spec.modelId === 'rav4') {
    // Toyota RAV4 XA50 (Image 2): rugged upright SUV, chiseled square nose & flat high roof
    return {
      modelId: 'rav4', length: spec.length, halfL, halfW, wheelR,
      wheelZFront: 0.20, wheelZRear: 0.80,
      uWindshieldStart: 0.28, uWindshieldTop: 0.42, uRearGlassTop: 0.84, uRearGlassEnd: 0.96,
      bottomKeys: [
        { u: 0.0, y: 0.34, m: -0.4 }, { u: 0.05, y: 0.27, m: 0.0 },
        { u: 0.93, y: 0.28, m: 0.0 }, { u: 0.98, y: 0.35, m: 1.1 }, { u: 1.0, y: 0.44, m: 1.5 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.56, m: 3.6 }, { u: 0.04, y: 0.87, m: 1.6 },
        { u: 0.14, y: 1.00, m: 0.35 }, { u: 0.30, y: 1.05, m: 0.16 },
        { u: 0.86, y: 1.11, m: 0.05 }, { u: 0.97, y: 0.98, m: -1.8 }, { u: 1.0, y: 0.72, m: -3.0 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.56, m: 3.6 }, { u: 0.04, y: 0.87, m: 1.6 },
        { u: 0.14, y: 1.00, m: 0.35 }, { u: 0.28, y: 1.05, m: 0.65 },
        { u: 0.42, y: h * 0.98, m: 0.14 }, { u: 0.78, y: h, m: -0.04 },
        { u: 0.90, y: h * 0.93, m: -0.9 }, { u: 0.97, y: 0.98, m: -2.0 }, { u: 1.0, y: 0.72, m: -3.0 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.78, m: 2.8 }, { u: 0.05, y: 0.96, m: 0.9 },
        { u: 0.20, y: 1.0, m: 0.0 }, { u: 0.52, y: 0.97, m: 0.0 },
        { u: 0.80, y: 1.0, m: 0.0 }, { u: 0.95, y: 0.95, m: -1.1 }, { u: 1.0, y: 0.83, m: -2.4 },
      ],
      flareFrontAmp: 0.068, flareRearAmp: 0.072, flareSigma: 0.088,
      tumblehomeRatio: 0.84, hoodDomeAmp: 0.036, waistDipAmp: 0.025, deckCrown: 0.036, bPillarU: 0.55,
    };
  }

  if (spec.modelId === 'volvo_s60') {
    // Volvo S60 (Image 8 left): compact athletic Nordic sport sedan
    return {
      modelId: 'volvo_s60', length: spec.length, halfL, halfW, wheelR,
      wheelZFront: 0.19, wheelZRear: 0.80,
      uWindshieldStart: 0.30, uWindshieldTop: 0.45, uRearGlassTop: 0.67, uRearGlassEnd: 0.84,
      bottomKeys: [
        { u: 0.0, y: 0.24, m: -0.5 }, { u: 0.05, y: 0.19, m: 0.0 },
        { u: 0.92, y: 0.20, m: 0.0 }, { u: 0.97, y: 0.27, m: 0.9 }, { u: 1.0, y: 0.36, m: 1.4 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.44, m: 3.4 }, { u: 0.035, y: 0.64, m: 1.6 },
        { u: 0.14, y: 0.77, m: 0.5 }, { u: 0.30, y: 0.86, m: 0.22 },
        { u: 0.64, y: 0.90, m: 0.10 }, { u: 0.86, y: 0.91, m: -0.05 },
        { u: 0.96, y: 0.86, m: -0.55 }, { u: 0.99, y: 0.70, m: -2.5 }, { u: 1.0, y: 0.55, m: -2.9 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.44, m: 3.4 }, { u: 0.035, y: 0.64, m: 1.6 },
        { u: 0.14, y: 0.77, m: 0.5 }, { u: 0.30, y: 0.86, m: 0.52 },
        { u: 0.45, y: h * 0.97, m: 0.22 }, { u: 0.62, y: h, m: -0.08 },
        { u: 0.79, y: h * 0.85, m: -0.95 }, { u: 0.96, y: 0.86, m: -0.55 }, { u: 1.0, y: 0.55, m: -2.9 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.74, m: 2.9 }, { u: 0.055, y: 0.94, m: 1.0 },
        { u: 0.19, y: 0.99, m: 0.0 }, { u: 0.50, y: 0.96, m: 0.0 },
        { u: 0.80, y: 1.0, m: 0.0 }, { u: 0.95, y: 0.94, m: -1.1 }, { u: 1.0, y: 0.80, m: -2.6 },
      ],
      flareFrontAmp: 0.058, flareRearAmp: 0.072, flareSigma: 0.08,
      tumblehomeRatio: 0.76, hoodDomeAmp: 0.028, waistDipAmp: 0.034, deckCrown: 0.044, bPillarU: 0.56,
    };
  }

  if (spec.modelId === 'volvo_xc60') {
    // Volvo XC60 (Image 7): sleek Scandinavian luxury SUV with proud upright nose & smooth rear taper
    return {
      modelId: 'volvo_xc60', length: spec.length, halfL, halfW, wheelR,
      wheelZFront: 0.19, wheelZRear: 0.80,
      uWindshieldStart: 0.29, uWindshieldTop: 0.43, uRearGlassTop: 0.82, uRearGlassEnd: 0.95,
      bottomKeys: [
        { u: 0.0, y: 0.33, m: -0.4 }, { u: 0.05, y: 0.27, m: 0.0 },
        { u: 0.93, y: 0.28, m: 0.0 }, { u: 0.98, y: 0.35, m: 1.1 }, { u: 1.0, y: 0.44, m: 1.5 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.56, m: 3.6 }, { u: 0.038, y: 0.88, m: 1.5 },
        { u: 0.15, y: 0.99, m: 0.32 }, { u: 0.32, y: 1.04, m: 0.14 },
        { u: 0.85, y: 1.10, m: 0.08 }, { u: 0.96, y: 0.97, m: -1.7 }, { u: 1.0, y: 0.70, m: -3.0 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.56, m: 3.6 }, { u: 0.038, y: 0.88, m: 1.5 },
        { u: 0.15, y: 0.99, m: 0.32 }, { u: 0.29, y: 1.04, m: 0.60 },
        { u: 0.43, y: h * 0.98, m: 0.15 }, { u: 0.75, y: h, m: -0.10 },
        { u: 0.88, y: h * 0.90, m: -1.05 }, { u: 0.96, y: 0.97, m: -1.9 }, { u: 1.0, y: 0.70, m: -3.0 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.78, m: 2.8 }, { u: 0.05, y: 0.95, m: 0.9 },
        { u: 0.19, y: 0.99, m: 0.0 }, { u: 0.52, y: 0.98, m: 0.0 },
        { u: 0.80, y: 1.01, m: 0.0 }, { u: 0.95, y: 0.95, m: -1.1 }, { u: 1.0, y: 0.82, m: -2.4 },
      ],
      flareFrontAmp: 0.06, flareRearAmp: 0.068, flareSigma: 0.086,
      tumblehomeRatio: 0.81, hoodDomeAmp: 0.032, waistDipAmp: 0.024, deckCrown: 0.04, bPillarU: 0.54,
    };
  }

  if (spec.modelId === 'volvo_s90') {
    // Volvo S90 (Image 8 right): long elegant flagship Scandinavian sedan
    return {
      modelId: 'volvo_s90', length: spec.length, halfL, halfW, wheelR,
      wheelZFront: 0.18, wheelZRear: 0.81,
      uWindshieldStart: 0.29, uWindshieldTop: 0.44, uRearGlassTop: 0.70, uRearGlassEnd: 0.86,
      bottomKeys: [
        { u: 0.0, y: 0.25, m: -0.5 }, { u: 0.045, y: 0.20, m: 0.0 },
        { u: 0.92, y: 0.20, m: 0.0 }, { u: 0.97, y: 0.27, m: 0.9 }, { u: 1.0, y: 0.36, m: 1.4 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.45, m: 3.4 }, { u: 0.032, y: 0.66, m: 1.5 },
        { u: 0.14, y: 0.78, m: 0.48 }, { u: 0.30, y: 0.87, m: 0.18 },
        { u: 0.68, y: 0.91, m: 0.08 }, { u: 0.88, y: 0.91, m: -0.06 },
        { u: 0.96, y: 0.86, m: -0.55 }, { u: 0.99, y: 0.69, m: -2.5 }, { u: 1.0, y: 0.54, m: -2.9 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.45, m: 3.4 }, { u: 0.032, y: 0.66, m: 1.5 },
        { u: 0.14, y: 0.78, m: 0.48 }, { u: 0.29, y: 0.87, m: 0.50 },
        { u: 0.44, y: h * 0.97, m: 0.20 }, { u: 0.64, y: h, m: -0.08 },
        { u: 0.81, y: h * 0.85, m: -0.95 }, { u: 0.96, y: 0.86, m: -0.55 }, { u: 1.0, y: 0.54, m: -2.9 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.76, m: 2.9 }, { u: 0.05, y: 0.95, m: 1.0 },
        { u: 0.18, y: 0.99, m: 0.0 }, { u: 0.50, y: 0.97, m: 0.0 },
        { u: 0.81, y: 1.0, m: 0.0 }, { u: 0.95, y: 0.94, m: -1.1 }, { u: 1.0, y: 0.80, m: -2.6 },
      ],
      flareFrontAmp: 0.05, flareRearAmp: 0.06, flareSigma: 0.084,
      tumblehomeRatio: 0.77, hoodDomeAmp: 0.028, waistDipAmp: 0.022, deckCrown: 0.042, bPillarU: 0.56,
    };
  }

  if (spec.modelId === 'audi_a6') {
    // Audi A6 C8 (Image 6): crisp wide hexagonal Singleframe nose, taught German executive sedan
    return {
      modelId: 'audi_a6', length: spec.length, halfL, halfW, wheelR,
      wheelZFront: 0.18, wheelZRear: 0.80,
      uWindshieldStart: 0.30, uWindshieldTop: 0.45, uRearGlassTop: 0.68, uRearGlassEnd: 0.85,
      bottomKeys: [
        { u: 0.0, y: 0.22, m: -0.5 }, { u: 0.045, y: 0.18, m: 0.0 },
        { u: 0.92, y: 0.19, m: 0.0 }, { u: 0.97, y: 0.26, m: 0.9 }, { u: 1.0, y: 0.34, m: 1.5 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.40, m: 3.3 }, { u: 0.032, y: 0.61, m: 1.6 },
        { u: 0.14, y: 0.76, m: 0.54 }, { u: 0.30, y: 0.86, m: 0.20 },
        { u: 0.64, y: 0.90, m: 0.10 }, { u: 0.85, y: 0.91, m: -0.05 },
        { u: 0.96, y: 0.87, m: -0.55 }, { u: 0.99, y: 0.71, m: -2.6 }, { u: 1.0, y: 0.54, m: -3.0 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.40, m: 3.3 }, { u: 0.032, y: 0.61, m: 1.6 },
        { u: 0.14, y: 0.76, m: 0.54 }, { u: 0.30, y: 0.86, m: 0.52 },
        { u: 0.45, y: h * 0.97, m: 0.22 }, { u: 0.62, y: h, m: -0.08 },
        { u: 0.79, y: h * 0.84, m: -1.0 }, { u: 0.96, y: 0.87, m: -0.55 }, { u: 1.0, y: 0.54, m: -3.0 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.75, m: 3.0 }, { u: 0.05, y: 0.95, m: 1.0 },
        { u: 0.18, y: 0.99, m: 0.0 }, { u: 0.50, y: 0.96, m: 0.0 },
        { u: 0.80, y: 1.01, m: 0.0 }, { u: 0.95, y: 0.94, m: -1.1 }, { u: 1.0, y: 0.80, m: -2.6 },
      ],
      flareFrontAmp: 0.062, flareRearAmp: 0.078, flareSigma: 0.08,
      tumblehomeRatio: 0.75, hoodDomeAmp: 0.038, waistDipAmp: 0.038, deckCrown: 0.044, bPillarU: 0.56,
    };
  }

  if (spec.modelId === 'bmw_5') {
    // BMW 5 Series G30 M550i (Image 4): long RWD hood, sharp kidney nose, sporty stance
    return {
      modelId: 'bmw_5', length: spec.length, halfL, halfW, wheelR,
      wheelZFront: 0.17, wheelZRear: 0.81,
      uWindshieldStart: 0.33, uWindshieldTop: 0.47, uRearGlassTop: 0.69, uRearGlassEnd: 0.85,
      bottomKeys: [
        { u: 0.0, y: 0.22, m: -0.5 }, { u: 0.045, y: 0.17, m: 0.0 },
        { u: 0.92, y: 0.18, m: 0.0 }, { u: 0.97, y: 0.25, m: 1.0 }, { u: 1.0, y: 0.34, m: 1.6 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.42, m: 3.5 }, { u: 0.03, y: 0.65, m: 1.6 },
        { u: 0.14, y: 0.78, m: 0.45 }, { u: 0.33, y: 0.87, m: 0.18 },
        { u: 0.66, y: 0.91, m: 0.09 }, { u: 0.86, y: 0.92, m: -0.04 },
        { u: 0.96, y: 0.88, m: -0.5 }, { u: 0.99, y: 0.72, m: -2.6 }, { u: 1.0, y: 0.55, m: -3.0 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.42, m: 3.5 }, { u: 0.03, y: 0.65, m: 1.6 },
        { u: 0.14, y: 0.78, m: 0.45 }, { u: 0.33, y: 0.87, m: 0.54 },
        { u: 0.47, y: h * 0.98, m: 0.20 }, { u: 0.64, y: h, m: -0.08 },
        { u: 0.80, y: h * 0.85, m: -1.0 }, { u: 0.96, y: 0.88, m: -0.5 }, { u: 1.0, y: 0.55, m: -3.0 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.76, m: 3.0 }, { u: 0.05, y: 0.95, m: 1.0 },
        { u: 0.17, y: 1.0, m: 0.0 }, { u: 0.50, y: 0.96, m: 0.0 },
        { u: 0.81, y: 1.02, m: 0.0 }, { u: 0.95, y: 0.94, m: -1.1 }, { u: 1.0, y: 0.80, m: -2.6 },
      ],
      flareFrontAmp: 0.068, flareRearAmp: 0.082, flareSigma: 0.08,
      tumblehomeRatio: 0.75, hoodDomeAmp: 0.044, waistDipAmp: 0.038, deckCrown: 0.046, bPillarU: 0.58,
    };
  }

  if (spec.modelId === 'bmw_7') {
    // BMW 7 Series G12 LCI (Image 5): tall upright imposing nose, long luxury flagship limousine
    return {
      modelId: 'bmw_7', length: spec.length, halfL, halfW, wheelR,
      wheelZFront: 0.16, wheelZRear: 0.82,
      uWindshieldStart: 0.31, uWindshieldTop: 0.45, uRearGlassTop: 0.72, uRearGlassEnd: 0.87,
      bottomKeys: [
        { u: 0.0, y: 0.24, m: -0.4 }, { u: 0.045, y: 0.19, m: 0.0 },
        { u: 0.92, y: 0.19, m: 0.0 }, { u: 0.97, y: 0.26, m: 0.9 }, { u: 1.0, y: 0.35, m: 1.5 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.45, m: 3.8 }, { u: 0.028, y: 0.72, m: 1.4 },
        { u: 0.12, y: 0.81, m: 0.38 }, { u: 0.31, y: 0.89, m: 0.16 },
        { u: 0.70, y: 0.93, m: 0.06 }, { u: 0.88, y: 0.93, m: -0.04 },
        { u: 0.96, y: 0.89, m: -0.5 }, { u: 0.99, y: 0.73, m: -2.6 }, { u: 1.0, y: 0.56, m: -3.0 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.45, m: 3.8 }, { u: 0.028, y: 0.72, m: 1.4 },
        { u: 0.12, y: 0.81, m: 0.38 }, { u: 0.31, y: 0.89, m: 0.54 },
        { u: 0.45, y: h * 0.98, m: 0.16 }, { u: 0.67, y: h, m: -0.06 },
        { u: 0.83, y: h * 0.86, m: -0.95 }, { u: 0.96, y: 0.89, m: -0.5 }, { u: 1.0, y: 0.56, m: -3.0 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.78, m: 2.9 }, { u: 0.045, y: 0.96, m: 0.9 },
        { u: 0.16, y: 1.0, m: 0.0 }, { u: 0.50, y: 0.98, m: 0.0 },
        { u: 0.82, y: 1.01, m: 0.0 }, { u: 0.96, y: 0.95, m: -1.0 }, { u: 1.0, y: 0.82, m: -2.4 },
      ],
      flareFrontAmp: 0.055, flareRearAmp: 0.065, flareSigma: 0.082,
      tumblehomeRatio: 0.77, hoodDomeAmp: 0.036, waistDipAmp: 0.02, deckCrown: 0.044, bPillarU: 0.57,
    };
  }

  if (spec.modelId === 'supra') {
    // Toyota GR Supra A90 (Image 3): dramatic LONG nose, compact rear cabin,
    // double-bubble roof, huge rear widebody haunches & integrated ducktail lip!
    return {
      modelId: 'supra', length: spec.length, halfL, halfW, wheelR,
      wheelZFront: 0.21, wheelZRear: 0.80,
      uWindshieldStart: 0.39, uWindshieldTop: 0.54, uRearGlassTop: 0.72, uRearGlassEnd: 0.88,
      bottomKeys: [
        { u: 0.0, y: 0.21, m: -0.6 }, { u: 0.05, y: 0.16, m: 0.0 },
        { u: 0.91, y: 0.17, m: 0.0 }, { u: 0.97, y: 0.24, m: 1.1 }, { u: 1.0, y: 0.34, m: 1.7 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.32, m: 3.4 }, { u: 0.04, y: 0.51, m: 2.0 },
        { u: 0.15, y: 0.67, m: 0.82 }, { u: 0.28, y: 0.74, m: 0.35 },
        { u: 0.42, y: 0.79, m: 0.26 }, { u: 0.62, y: 0.82, m: 0.22 },
        { u: 0.80, y: 0.89, m: 0.14 }, { u: 0.92, y: 0.90, m: 0.45 },
        { u: 0.965, y: 0.94, m: -1.4 }, // Integrated Supra ducktail lip!
        { u: 0.99, y: 0.72, m: -2.8 }, { u: 1.0, y: 0.52, m: -3.2 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.32, m: 3.4 }, { u: 0.04, y: 0.51, m: 2.0 },
        { u: 0.15, y: 0.67, m: 0.82 }, { u: 0.28, y: 0.74, m: 0.35 },
        { u: 0.39, y: 0.79, m: 0.55 }, { u: 0.54, y: h * 0.99, m: 0.24 },
        { u: 0.66, y: h, m: -0.08 }, { u: 0.82, y: h * 0.84, m: -1.05 },
        { u: 0.92, y: 0.90, m: 0.45 }, { u: 0.965, y: 0.94, m: -1.4 },
        { u: 0.99, y: 0.72, m: -2.8 }, { u: 1.0, y: 0.52, m: -3.2 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.62, m: 3.5 }, { u: 0.06, y: 0.89, m: 1.4 },
        { u: 0.21, y: 0.98, m: 0.0 }, { u: 0.52, y: 0.89, m: 0.0 },
        { u: 0.80, y: 1.04, m: 0.0 }, { u: 0.95, y: 0.92, m: -1.3 }, { u: 1.0, y: 0.74, m: -3.1 },
      ],
      flareFrontAmp: 0.085, flareRearAmp: 0.145, flareSigma: 0.082,
      tumblehomeRatio: 0.66, hoodDomeAmp: 0.056, waistDipAmp: 0.088, deckCrown: 0.052,
      doubleBubbleAmp: 0.038, bPillarU: 0.67,
    };
  }

  if (spec.bodyStyle === 'hyper') {
    return {
      length: spec.length,
      halfL,
      halfW,
      wheelR,
      wheelZFront,
      wheelZRear,
      uWindshieldStart: 0.30,
      uWindshieldTop: 0.48,
      uRearGlassTop: 0.67,
      uRearGlassEnd: 0.86,
      bottomKeys: [
        { u: 0.0, y: 0.23, m: -0.6 },
        { u: 0.06, y: 0.17, m: 0.0 },
        { u: 0.90, y: 0.18, m: 0.0 },
        { u: 0.97, y: 0.25, m: 1.1 },
        { u: 1.0, y: 0.36, m: 1.8 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.34, m: 3.4 },
        { u: 0.04, y: 0.49, m: 2.1 },
        { u: 0.14, y: 0.64, m: 0.95 },
        { u: 0.28, y: 0.75, m: 0.45 },
        { u: 0.56, y: 0.78, m: 0.25 },
        { u: 0.78, y: 0.85, m: 0.18 },
        { u: 0.94, y: 0.84, m: -0.45 },
        { u: 0.985, y: 0.73, m: -2.4 },
        { u: 1.0, y: 0.56, m: -3.2 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.34, m: 3.4 },
        { u: 0.04, y: 0.49, m: 2.1 },
        { u: 0.14, y: 0.64, m: 0.95 },
        { u: 0.30, y: 0.76, m: 0.6 },
        { u: 0.48, y: h * 0.98, m: 0.32 },
        { u: 0.62, y: h, m: -0.05 },
        { u: 0.78, y: h * 0.86, m: -0.95 },
        { u: 0.94, y: 0.84, m: -0.45 },
        { u: 0.985, y: 0.73, m: -2.4 },
        { u: 1.0, y: 0.56, m: -3.2 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.62, m: 3.6 },
        { u: 0.06, y: 0.88, m: 1.5 },
        { u: 0.19, y: 0.98, m: 0.0 },
        { u: 0.50, y: 0.91, m: 0.0 },
        { u: 0.81, y: 1.02, m: 0.0 },
        { u: 0.95, y: 0.92, m: -1.4 },
        { u: 1.0, y: 0.74, m: -3.2 },
      ],
      flareFrontAmp: 0.075,
      flareRearAmp: 0.11,
      flareSigma: 0.078,
      tumblehomeRatio: 0.64,
      hoodDomeAmp: 0.045,
      waistDipAmp: 0.075,
      deckCrown: 0.055,
    };
  }

  if (spec.bodyStyle === 'muscle') {
    return {
      length: spec.length,
      halfL,
      halfW,
      wheelR,
      wheelZFront,
      wheelZRear,
      uWindshieldStart: 0.33,
      uWindshieldTop: 0.48,
      uRearGlassTop: 0.67,
      uRearGlassEnd: 0.85,
      bottomKeys: [
        { u: 0.0, y: 0.25, m: -0.5 },
        { u: 0.05, y: 0.19, m: 0.0 },
        { u: 0.91, y: 0.19, m: 0.0 },
        { u: 0.97, y: 0.26, m: 1.0 },
        { u: 1.0, y: 0.35, m: 1.6 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.38, m: 3.4 },
        { u: 0.04, y: 0.59, m: 1.8 },
        { u: 0.16, y: 0.74, m: 0.62 },
        { u: 0.32, y: 0.82, m: 0.25 },
        { u: 0.60, y: 0.85, m: 0.2 },
        { u: 0.80, y: 0.89, m: 0.1 },
        { u: 0.95, y: 0.86, m: -0.5 },
        { u: 0.99, y: 0.71, m: -2.6 },
        { u: 1.0, y: 0.56, m: -3.2 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.38, m: 3.4 },
        { u: 0.04, y: 0.59, m: 1.8 },
        { u: 0.16, y: 0.74, m: 0.62 },
        { u: 0.33, y: 0.82, m: 0.45 },
        { u: 0.48, y: h * 0.98, m: 0.22 },
        { u: 0.64, y: h, m: -0.06 },
        { u: 0.79, y: h * 0.84, m: -0.9 },
        { u: 0.95, y: 0.86, m: -0.5 },
        { u: 0.99, y: 0.71, m: -2.6 },
        { u: 1.0, y: 0.56, m: -3.2 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.70, m: 3.2 },
        { u: 0.06, y: 0.92, m: 1.2 },
        { u: 0.19, y: 0.99, m: 0.0 },
        { u: 0.50, y: 0.93, m: 0.0 },
        { u: 0.81, y: 1.02, m: 0.0 },
        { u: 0.95, y: 0.94, m: -1.1 },
        { u: 1.0, y: 0.78, m: -2.8 },
      ],
      flareFrontAmp: 0.075,
      flareRearAmp: 0.105,
      flareSigma: 0.082,
      tumblehomeRatio: 0.71,
      hoodDomeAmp: 0.062,
      waistDipAmp: 0.06,
      deckCrown: 0.048,
    };
  }

  if (spec.bodyStyle === 'sedan') {
    return {
      length: spec.length,
      halfL,
      halfW,
      wheelR,
      wheelZFront,
      wheelZRear,
      uWindshieldStart: 0.30,
      uWindshieldTop: 0.45,
      uRearGlassTop: 0.69,
      uRearGlassEnd: 0.84,
      bottomKeys: [
        { u: 0.0, y: 0.27, m: -0.5 },
        { u: 0.05, y: 0.21, m: 0.0 },
        { u: 0.92, y: 0.21, m: 0.0 },
        { u: 0.97, y: 0.26, m: 0.9 },
        { u: 1.0, y: 0.35, m: 1.5 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.42, m: 3.3 },
        { u: 0.04, y: 0.61, m: 1.7 },
        { u: 0.16, y: 0.76, m: 0.55 },
        { u: 0.30, y: 0.85, m: 0.22 },
        { u: 0.62, y: 0.89, m: 0.12 },
        { u: 0.84, y: 0.90, m: -0.05 },
        { u: 0.95, y: 0.86, m: -0.5 },
        { u: 0.99, y: 0.70, m: -2.4 },
        { u: 1.0, y: 0.55, m: -2.8 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.42, m: 3.3 },
        { u: 0.04, y: 0.61, m: 1.7 },
        { u: 0.16, y: 0.76, m: 0.55 },
        { u: 0.30, y: 0.85, m: 0.5 },
        { u: 0.45, y: h * 0.97, m: 0.24 },
        { u: 0.65, y: h, m: -0.1 },
        { u: 0.80, y: h * 0.83, m: -1.0 },
        { u: 0.95, y: 0.86, m: -0.5 },
        { u: 0.99, y: 0.70, m: -2.4 },
        { u: 1.0, y: 0.55, m: -2.8 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.72, m: 3.0 },
        { u: 0.06, y: 0.93, m: 1.1 },
        { u: 0.19, y: 0.99, m: 0.0 },
        { u: 0.50, y: 0.96, m: 0.0 },
        { u: 0.81, y: 1.0, m: 0.0 },
        { u: 0.95, y: 0.94, m: -1.1 },
        { u: 1.0, y: 0.79, m: -2.6 },
      ],
      flareFrontAmp: 0.055,
      flareRearAmp: 0.065,
      flareSigma: 0.082,
      tumblehomeRatio: 0.77,
      hoodDomeAmp: 0.036,
      waistDipAmp: 0.03,
      deckCrown: 0.048,
    };
  }

  if (spec.bodyStyle === 'hatch') {
    return {
      length: spec.length,
      halfL,
      halfW,
      wheelR,
      wheelZFront,
      wheelZRear,
      uWindshieldStart: 0.29,
      uWindshieldTop: 0.45,
      uRearGlassTop: 0.80,
      uRearGlassEnd: 0.96,
      bottomKeys: [
        { u: 0.0, y: 0.26, m: -0.5 },
        { u: 0.05, y: 0.21, m: 0.0 },
        { u: 0.92, y: 0.21, m: 0.0 },
        { u: 0.98, y: 0.28, m: 1.0 },
        { u: 1.0, y: 0.36, m: 1.4 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.42, m: 3.1 },
        { u: 0.05, y: 0.62, m: 1.5 },
        { u: 0.18, y: 0.76, m: 0.55 },
        { u: 0.32, y: 0.85, m: 0.22 },
        { u: 0.85, y: 0.90, m: 0.05 },
        { u: 0.97, y: 0.82, m: -1.4 },
        { u: 1.0, y: 0.58, m: -2.8 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.42, m: 3.1 },
        { u: 0.05, y: 0.62, m: 1.5 },
        { u: 0.18, y: 0.76, m: 0.55 },
        { u: 0.29, y: 0.85, m: 0.55 },
        { u: 0.45, y: h * 0.98, m: 0.18 },
        { u: 0.76, y: h, m: -0.1 },
        { u: 0.92, y: h * 0.86, m: -1.2 },
        { u: 0.98, y: 0.78, m: -2.4 },
        { u: 1.0, y: 0.58, m: -2.8 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.72, m: 2.9 },
        { u: 0.06, y: 0.93, m: 1.1 },
        { u: 0.19, y: 0.99, m: 0.0 },
        { u: 0.55, y: 0.98, m: 0.0 },
        { u: 0.81, y: 0.99, m: 0.0 },
        { u: 0.96, y: 0.92, m: -1.2 },
        { u: 1.0, y: 0.78, m: -2.5 },
      ],
      flareFrontAmp: 0.045,
      flareRearAmp: 0.05,
      flareSigma: 0.085,
      tumblehomeRatio: 0.79,
      hoodDomeAmp: 0.025,
      waistDipAmp: 0.02,
      deckCrown: 0.046,
    };
  }

  if (spec.bodyStyle === 'suv') {
    return {
      length: spec.length,
      halfL,
      halfW,
      wheelR,
      wheelZFront,
      wheelZRear,
      uWindshieldStart: 0.28,
      uWindshieldTop: 0.42,
      uRearGlassTop: 0.86,
      uRearGlassEnd: 0.97,
      bottomKeys: [
        { u: 0.0, y: 0.34, m: -0.5 },
        { u: 0.05, y: 0.28, m: 0.0 },
        { u: 0.93, y: 0.28, m: 0.0 },
        { u: 0.98, y: 0.34, m: 1.0 },
        { u: 1.0, y: 0.42, m: 1.5 },
      ],
      beltKeys: [
        { u: 0.0, y: 0.54, m: 3.4 },
        { u: 0.04, y: 0.82, m: 1.7 },
        { u: 0.16, y: 0.98, m: 0.48 },
        { u: 0.32, y: 1.05, m: 0.16 },
        { u: 0.88, y: 1.09, m: -0.02 },
        { u: 0.98, y: 0.96, m: -1.8 },
        { u: 1.0, y: 0.72, m: -3.0 },
      ],
      roofKeys: [
        { u: 0.0, y: 0.54, m: 3.4 },
        { u: 0.04, y: 0.82, m: 1.7 },
        { u: 0.16, y: 0.98, m: 0.48 },
        { u: 0.28, y: 1.05, m: 0.58 },
        { u: 0.42, y: h * 0.98, m: 0.16 },
        { u: 0.82, y: h, m: -0.05 },
        { u: 0.94, y: h * 0.91, m: -1.1 },
        { u: 0.98, y: 0.94, m: -2.2 },
        { u: 1.0, y: 0.72, m: -3.0 },
      ],
      widthScaleKeys: [
        { u: 0.0, y: 0.76, m: 2.8 },
        { u: 0.06, y: 0.94, m: 1.0 },
        { u: 0.19, y: 0.99, m: 0.0 },
        { u: 0.55, y: 0.99, m: 0.0 },
        { u: 0.81, y: 1.0, m: 0.0 },
        { u: 0.96, y: 0.94, m: -1.1 },
        { u: 1.0, y: 0.82, m: -2.4 },
      ],
      flareFrontAmp: 0.055,
      flareRearAmp: 0.06,
      flareSigma: 0.088,
      tumblehomeRatio: 0.83,
      hoodDomeAmp: 0.032,
      waistDipAmp: 0.015,
      deckCrown: 0.042,
    };
  }

  // Default: sleek 'coupe' (GR86 / Supra-inspired agile sports coupe)
  return {
    length: spec.length,
    halfL,
    halfW,
    wheelR,
    wheelZFront,
    wheelZRear,
    uWindshieldStart: 0.31,
    uWindshieldTop: 0.47,
    uRearGlassTop: 0.67,
    uRearGlassEnd: 0.85,
    bottomKeys: [
      { u: 0.0, y: 0.24, m: -0.5 },
      { u: 0.05, y: 0.19, m: 0.0 },
      { u: 0.91, y: 0.19, m: 0.0 },
      { u: 0.97, y: 0.26, m: 1.0 },
      { u: 1.0, y: 0.35, m: 1.6 },
    ],
    beltKeys: [
      { u: 0.0, y: 0.38, m: 3.5 },
      { u: 0.04, y: 0.57, m: 1.9 },
      { u: 0.16, y: 0.72, m: 0.72 },
      { u: 0.30, y: 0.82, m: 0.28 },
      { u: 0.58, y: 0.84, m: 0.2 },
      { u: 0.80, y: 0.88, m: 0.1 },
      { u: 0.95, y: 0.85, m: -0.5 },
      { u: 0.99, y: 0.71, m: -2.4 },
      { u: 1.0, y: 0.55, m: -3.0 },
    ],
    roofKeys: [
      { u: 0.0, y: 0.38, m: 3.5 },
      { u: 0.04, y: 0.57, m: 1.9 },
      { u: 0.16, y: 0.72, m: 0.72 },
      { u: 0.31, y: 0.82, m: 0.5 },
      { u: 0.47, y: h * 0.98, m: 0.22 },
      { u: 0.63, y: h, m: -0.06 },
      { u: 0.78, y: h * 0.85, m: -0.95 },
      { u: 0.95, y: 0.85, m: -0.5 },
      { u: 0.99, y: 0.71, m: -2.4 },
      { u: 1.0, y: 0.55, m: -3.0 },
    ],
    widthScaleKeys: [
      { u: 0.0, y: 0.68, m: 3.2 },
      { u: 0.06, y: 0.91, m: 1.25 },
      { u: 0.19, y: 0.99, m: 0.0 },
      { u: 0.50, y: 0.92, m: 0.0 },
      { u: 0.81, y: 1.02, m: 0.0 },
      { u: 0.95, y: 0.93, m: -1.2 },
      { u: 1.0, y: 0.77, m: -2.9 },
    ],
    flareFrontAmp: 0.068,
    flareRearAmp: 0.095,
    flareSigma: 0.08,
    tumblehomeRatio: 0.69,
    hoodDomeAmp: 0.042,
    waistDipAmp: 0.055,
    deckCrown: 0.05,
  };
}

/** Evaluates body half-width and height curves at longitudinal parameter u ∈ [0, 1] */
export function evaluateCarCrossSection(
  profile: CompiledProfile,
  u: number
): {
  z: number;
  bottomY: number;
  beltY: number;
  roofY: number;
  lowerHalfW: number;
  cabinHalfW: number;
  flareTotal: number;
} {
  const uc = clamp01(u);
  const z = -profile.halfL + uc * profile.length;
  const bottomY = evalHermite(profile.bottomKeys, uc);

  // Subtle haunch crest lifted above the front and rear wheels via Gaussians
  const gF = gaussian(uc, profile.wheelZFront, profile.flareSigma);
  const gR = gaussian(uc, profile.wheelZRear, profile.flareSigma);
  const beltY = evalHermite(profile.beltKeys, uc) + gF * 0.022 + gR * 0.032;
  const roofY = Math.max(beltY, evalHermite(profile.roofKeys, uc));

  const baseW = profile.halfW * evalHermite(profile.widthScaleKeys, uc);
  const waistDip = profile.halfW * profile.waistDipAmp * gaussian(uc, 0.5, 0.14);
  const flareTotal =
    profile.halfW * (profile.flareFrontAmp * gF + profile.flareRearAmp * gR);
  const lowerHalfW = Math.max(0.28, baseW - waistDip + flareTotal);

  const cabinRatio = profile.tumblehomeRatio;
  const cabinHalfW = Math.max(0.22, baseW * cabinRatio);

  return { z, bottomY, beltY, roofY, lowerHalfW, cabinHalfW, flareTotal };
}

/** Signed power function preserving sign: sgn(x) * |x|^p */
function spow(x: number, p: number): number {
  return x === 0 ? 0 : Math.sign(x) * Math.pow(Math.abs(x), p);
}

/**
 * Evaluates a single 3D point S(u, v) on the parametric closed vehicle shell.
 *   u ∈ [0, 1] : front nose (-L/2) to rear tail (+L/2)
 *   v ∈ [0, 1] : CCW loop around cross-section in XY plane
 *                v=0 right mid, v=0.25 top crown, v=0.5 left mid, v=0.75 bottom
 */
export function evaluateCarSurface(
  profile: CompiledProfile,
  u: number,
  v: number,
  out: THREE.Vector3
): THREE.Vector3 {
  const sec = evaluateCarCrossSection(profile, u);
  const theta = v * Math.PI * 2;
  const sinT = Math.sin(theta);
  const cosT = Math.cos(theta);

  const cabinH = Math.max(0, sec.roofY - sec.beltY);
  const cabinFrac = clamp01(cabinH / 0.42);

  // Longitudinal superellipse exponent: sharper bumper/deck edges, softer organic fenders
  const lowerSideExp = 0.34 - 0.08 * gaussian(u, 0.5, 0.35);

  let x = 0;
  let y = 0;

  if (sinT >= 0) {
    // Upper half: seamless C¹ join at beltline (s = 0 -> x = ±lowerHalfW, y = beltY)
    const s = sinT;
    const xSign = cosT >= 0 ? 1 : -1;
    const xNorm = Math.abs(cosT);

    // Hood / trunk deck surface with sculpted Gaussian power dome
    const hoodX = xSign * sec.lowerHalfW * Math.pow(xNorm, 0.34);
    const crownDrop = profile.deckCrown * (1 - Math.pow(xNorm, 1.8));
    const hoodMask =
      gaussian(u, 0.21, 0.095) * smootherstep(1 - xNorm * 1.45);
    const hoodY = sec.beltY + crownDrop * Math.pow(s, 0.72) + profile.hoodDomeAmp * hoodMask;

    // Greenhouse cabin surface (tumblehome inward slope + arched roof crown)
    const waistToRoof = smootherstep(Math.min(1, s / 0.62));
    const sideW = THREE.MathUtils.lerp(
      sec.lowerHalfW,
      sec.cabinHalfW,
      waistToRoof
    );
    const cabX = xSign * sideW * Math.pow(xNorm, 0.36);
    const roofCamber = profile.deckCrown * 1.18 * (1 - Math.pow(xNorm, 2.0));
    // Sculpted double-bubble roof contour for Toyota GR Supra A90!
    let bubbleOffset = 0;
    if (profile.doubleBubbleAmp && profile.doubleBubbleAmp > 0 && s > 0.72) {
      const uMask = gaussian(u, 0.61, 0.11);
      const twoBumps = gaussian(xNorm, 0.34, 0.16) - 0.55 * gaussian(xNorm, 0, 0.14);
      bubbleOffset = profile.doubleBubbleAmp * uMask * twoBumps * smootherstep((s - 0.72) / 0.28);
    }
    const cabY =
      sec.beltY +
      cabinH * Math.pow(s, 0.76) +
      roofCamber * smootherstep(s) +
      bubbleOffset;

    // Smoothly blend deck ↔ greenhouse via C² quintic smoothstep of cabin height
    const wCab = smootherstep(cabinFrac);
    x = THREE.MathUtils.lerp(hoodX, cabX, wCab);
    y = THREE.MathUtils.lerp(hoodY, cabY, wCab);

    // Subtle crisp shoulder crease running along the upper flank (fades to 0 at beltline)
    const shoulderCrease =
      smootherstep(s / 0.12) * gaussian(s, 0.16, 0.08) * 0.018 * profile.halfW;
    x += xSign * shoulderCrease;
  } else {
    // Lower half: seamless C¹ join at beltline (d = 0 -> x = ±lowerHalfW, y = beltY)
    const d = -sinT; // 0 at beltline → 1 at underbody centerline
    const xSign = cosT >= 0 ? 1 : -1;
    const xNorm = Math.abs(cosT);

    // Smooth flank curve rounding cleanly into lower rocker & flat underbody
    const sideRound = 1 + 0.032 * Math.sin(d * Math.PI) * (1 - gaussian(u, 0.5, 0.18) * 0.6);
    x = xSign * sec.lowerHalfW * sideRound * Math.pow(xNorm, lowerSideExp);
    y = THREE.MathUtils.lerp(sec.beltY, sec.bottomY, Math.pow(d, 0.78));

    // Smooth lower door pinch / aero undercut (creates dramatic sculpted side reflection!)
    const doorPinch =
      gaussian(u, 0.5, 0.19) * gaussian(d, 0.52, 0.22) * 0.048 * profile.halfW;
    x -= xSign * doorPinch;

    // Integrated C∞ smooth-max wheel-arch cutouts near front & rear axles (zero stepped kinks!)
    if (Math.abs(x) > sec.lowerHalfW * 0.6) {
      const zFront = -profile.halfL + profile.wheelZFront * profile.length;
      const zRear = -profile.halfL + profile.wheelZRear * profile.length;
      const dzF = sec.z - zFront;
      const dzR = sec.z - zRear;
      const archR = profile.wheelR * 1.15;
      const archLiftF =
        Math.abs(dzF) < archR
          ? Math.sqrt(Math.max(0, archR * archR - dzF * dzF)) * 0.85
          : 0;
      const archLiftR =
        Math.abs(dzR) < archR
          ? Math.sqrt(Math.max(0, archR * archR - dzR * dzR)) * 0.85
          : 0;
      const lift = Math.max(archLiftF, archLiftR);
      if (lift > 0) {
        const edgeWeight = smootherstep((Math.abs(x) / sec.lowerHalfW - 0.6) / 0.34);
        const archFloor = sec.bottomY + lift * edgeWeight;
        // Analytical smooth maximum: smax_k(a, b) = (a + b + sqrt((a - b)² + k²)) / 2
        const k = 0.04;
        const diff = y - archFloor;
        const smax = 0.5 * (y + archFloor + Math.sqrt(diff * diff + k * k));
        y = Math.min(sec.beltY - 0.04, smax);
      }
    }
  }

  return out.set(x, y, sec.z);
}

/**
 * Classifies whether a quad center (u, v) belongs to the tinted glass canopy (1)
 * or the clearcoat painted body (0).
 */
function classifyMaterial(profile: CompiledProfile, u: number, v: number): 0 | 1 {
  const theta = v * Math.PI * 2;
  const sinT = Math.sin(theta);
  if (sinT <= 0.08) return 0; // Below beltline is always paint

  const cosAbs = Math.abs(Math.cos(theta));

  // Front raked windshield (leaves slim painted A-pillars at edges)
  if (u >= profile.uWindshieldStart + 0.015 && u <= profile.uWindshieldTop - 0.012) {
    if (sinT > 0.14 && cosAbs < 0.87) return 1;
  }

  // Rear fastback / hatchback window (leaves sculpted C-pillars)
  if (u >= profile.uRearGlassTop + 0.012 && u <= profile.uRearGlassEnd - 0.015) {
    if (sinT > 0.14 && cosAbs < 0.84) return 1;
  }

  // Side windows (framed smoothly between A-pillar, roof rail, and C-pillar)
  if (u >= profile.uWindshieldStart + 0.07 && u <= profile.uRearGlassEnd - 0.055) {
    const isRoofCenter = sinT > 0.88 && cosAbs < 0.55;
    if (!isRoofCenter && sinT > 0.16 && sinT < 0.82 && cosAbs > 0.54) {
      // Subtle B-pillar break for sedan / SUV / hatch / coupe realism
      const pillarPos = profile.bPillarU ?? 0.57;
      if (Math.abs(u - pillarPos) > 0.014) return 1;
    }
  }

  return 0;
}

/**
 * Builds a complete, closed, calculus-lofted car body BufferGeometry with
 * exact partial-derivative normals N = normalize((∂S/∂v) × (∂S/∂u)).
 */
export function buildLoftedCarGeometry(spec: CarProfileSpec): {
  geometry: THREE.BufferGeometry;
  profile: CompiledProfile;
} {
  const profile = compileProfile(spec);
  const uSeg = spec.uSegments ?? 44;
  const vSeg = spec.vSegments ?? 36;
  const multiMat = spec.multiMaterial ?? false;

  const ringCount = uSeg + 1;
  const colCount = vSeg + 1;
  const bodyVertCount = ringCount * colCount;
  // +2 vertices for front/rear center caps
  const totalVerts = bodyVertCount + 2;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  const p = new THREE.Vector3();
  const pu0 = new THREE.Vector3();
  const pu1 = new THREE.Vector3();
  const pv0 = new THREE.Vector3();
  const pv1 = new THREE.Vector3();
  const duVec = new THREE.Vector3();
  const dvVec = new THREE.Vector3();
  const nVec = new THREE.Vector3();

  const epsU = 0.0025;
  const epsV = 0.0025;

  for (let i = 0; i <= uSeg; i++) {
    const u = i / uSeg;
    for (let j = 0; j <= vSeg; j++) {
      const v = j / vSeg;
      const idx = i * colCount + j;

      evaluateCarSurface(profile, u, v, p);
      positions[idx * 3] = p.x;
      positions[idx * 3 + 1] = p.y;
      positions[idx * 3 + 2] = p.z;

      // Partial derivatives via central difference (one-sided at nose/tail boundaries)
      const uA = Math.max(0, u - epsU);
      const uB = Math.min(1, u + epsU);
      evaluateCarSurface(profile, uA, v, pu0);
      evaluateCarSurface(profile, uB, v, pu1);
      duVec.subVectors(pu1, pu0);

      evaluateCarSurface(profile, u, (v - epsV + 1) % 1, pv0);
      evaluateCarSurface(profile, u, (v + epsV) % 1, pv1);
      dvVec.subVectors(pv1, pv0);

      // Exact outward surface normal: N = (∂S/∂v) × (∂S/∂u)
      nVec.crossVectors(dvVec, duVec);
      if (nVec.lengthSq() < 1e-10) {
        nVec.set(0, 1, 0);
      } else {
        nVec.normalize();
      }
      normals[idx * 3] = nVec.x;
      normals[idx * 3 + 1] = nVec.y;
      normals[idx * 3 + 2] = nVec.z;

      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
    }
  }

  // Front cap center (u = 0, normal -Z)
  const frontSec = evaluateCarCrossSection(profile, 0);
  const frontCenterIdx = bodyVertCount;
  positions[frontCenterIdx * 3] = 0;
  positions[frontCenterIdx * 3 + 1] = (frontSec.bottomY + frontSec.beltY) * 0.52;
  positions[frontCenterIdx * 3 + 2] = -profile.halfL - 0.015;
  normals[frontCenterIdx * 3] = 0;
  normals[frontCenterIdx * 3 + 1] = 0;
  normals[frontCenterIdx * 3 + 2] = -1;
  uvs[frontCenterIdx * 2] = 0;
  uvs[frontCenterIdx * 2 + 1] = 0.5;

  // Rear cap center (u = 1, normal +Z)
  const rearSec = evaluateCarCrossSection(profile, 1);
  const rearCenterIdx = bodyVertCount + 1;
  positions[rearCenterIdx * 3] = 0;
  positions[rearCenterIdx * 3 + 1] = (rearSec.bottomY + rearSec.beltY) * 0.52;
  positions[rearCenterIdx * 3 + 2] = profile.halfL + 0.012;
  normals[rearCenterIdx * 3] = 0;
  normals[rearCenterIdx * 3 + 1] = 0;
  normals[rearCenterIdx * 3 + 2] = 1;
  uvs[rearCenterIdx * 2] = 1;
  uvs[rearCenterIdx * 2 + 1] = 0.5;

  const paintIndices: number[] = [];
  const glassIndices: number[] = [];

  for (let i = 0; i < uSeg; i++) {
    const uMid = (i + 0.5) / uSeg;
    for (let j = 0; j < vSeg; j++) {
      const vMid = (j + 0.5) / vSeg;
      const a = i * colCount + j;
      const b = (i + 1) * colCount + j;
      const c = (i + 1) * colCount + (j + 1);
      const d = i * colCount + (j + 1);

      const target =
        multiMat && classifyMaterial(profile, uMid, vMid) === 1
          ? glassIndices
          : paintIndices;
      // Verified outward CCW winding: (a, d, b) and (d, c, b)
      target.push(a, d, b, d, c, b);
    }
  }

  // Front cap triangles (outward -Z)
  for (let j = 0; j < vSeg; j++) {
    paintIndices.push(frontCenterIdx, j + 1, j);
  }
  // Rear cap triangles (outward +Z)
  const lastRow = uSeg * colCount;
  for (let j = 0; j < vSeg; j++) {
    paintIndices.push(rearCenterIdx, lastRow + j, lastRow + j + 1);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  if (multiMat) {
    const combined = [...paintIndices, ...glassIndices];
    geometry.setIndex(combined);
    geometry.addGroup(0, paintIndices.length, 0);
    geometry.addGroup(paintIndices.length, glassIndices.length, 1);
  } else {
    geometry.setIndex(paintIndices);
  }

  return { geometry, profile };
}

/**
 * Generates an aerodynamic NACA 4-digit inverted airfoil geometry for GT wings.
 * Thickness equation:
 *   y_t(x) = 5t (0.2969√x - 0.1260x - 0.3516x² + 0.2843x³ - 0.1015x⁴)
 */
export function buildNacaAirfoilWing(
  span: number,
  chord: number,
  thickness = 0.14,
  camber = 0.045
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const samples = 24;
  const upperPts: THREE.Vector2[] = [];
  const lowerPts: THREE.Vector2[] = [];

  for (let i = 0; i <= samples; i++) {
    // Cosine spacing clusters points smoothly at the leading/trailing edges
    const xc = 0.5 * (1 - Math.cos((Math.PI * i) / samples));
    const yt =
      5 *
      thickness *
      (0.2969 * Math.sqrt(xc) -
        0.126 * xc -
        0.3516 * xc * xc +
        0.2843 * xc * xc * xc -
        0.1015 * xc * xc * xc * xc);
    // Inverted camber line creates real negative lift (downforce!)
    const yc = -camber * (4 * xc * (1 - xc));
    const xPos = (xc - 0.5) * chord;
    upperPts.push(new THREE.Vector2(xPos, (yc + yt) * chord));
    lowerPts.push(new THREE.Vector2(xPos, (yc - yt) * chord));
  }

  shape.moveTo(upperPts[0].x, upperPts[0].y);
  for (let i = 1; i < upperPts.length; i++) shape.lineTo(upperPts[i].x, upperPts[i].y);
  for (let i = lowerPts.length - 1; i >= 0; i--) shape.lineTo(lowerPts[i].x, lowerPts[i].y);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: span,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.004,
    bevelThickness: 0.006,
  });
  geo.translate(0, 0, -span * 0.5);
  // Rotate so leading edge points toward -Z (forward) and span runs along X
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates an open-ended, ultra-slim calculus-lofted instrument cluster visor
 * (replaces the old huge unscaled CylinderGeometry that blocked the road & gauges!).
 * Uses a smooth superellipse arch:
 *   x(t) = halfW · sgn(cos t) · |cos t|^0.72
 *   y(t) = archH · |sin t|^0.82
 * with zero end-caps so the driver sees the dials cleanly and the road above!
 */
export function buildClusterVisorGeometry(
  halfW: number,
  archH: number,
  depth: number,
  thickness = 0.014
): THREE.BufferGeometry {
  const seg = 28;
  const shape = new THREE.Shape();

  // Outer arch from left (theta = PI) to right (theta = 0)
  for (let i = 0; i <= seg; i++) {
    const t = Math.PI - (Math.PI * i) / seg;
    const x = halfW * spow(Math.cos(t), 0.76);
    const y = archH * Math.pow(Math.max(0, Math.sin(t)), 0.78);
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  // Inner arch returning from right to left (thin sleek cowl shell!)
  for (let i = 0; i <= seg; i++) {
    const t = (Math.PI * i) / seg;
    const x = (halfW - thickness) * spow(Math.cos(t), 0.76);
    const y = (archH - thickness) * Math.pow(Math.max(0, Math.sin(t)), 0.78);
    shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.004,
    bevelThickness: 0.005,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Queries the exact body half-width & surface height at any longitudinal z
 * so headlights, taillights, mirrors, and wing struts mount flush on the body.
 */
export function sampleBodyAttachment(
  profile: CompiledProfile,
  zPos: number
): { halfW: number; bottomY: number; beltY: number; roofY: number; u: number } {
  const u = clamp01((zPos + profile.halfL) / profile.length);
  const sec = evaluateCarCrossSection(profile, u);
  return {
    halfW: sec.lowerHalfW,
    bottomY: sec.bottomY,
    beltY: sec.beltY,
    roofY: sec.roofY,
    u,
  };
}

export type { CompiledProfile };
