/**
 * Glaze code color: type + tone digit + intensity digits.
 * e.g. G7386 → Glossy, tone 7 (purple), intensity 38
 *      SM2140 → Semi-matte, tone 2 (pink), intensity 14
 *      T0040 → Transparent, tone 0 (white), intensity 04
 */

export type GlazeTypeCode = 'G' | 'T' | 'M' | 'SM' | 'A' | 'unknown';

export type ParsedGlazeCode = {
    type: GlazeTypeCode;
    tone: number | null;
    intensity: number | null;
};

const TYPE_LABEL: Record<Exclude<GlazeTypeCode, 'unknown'>, string> = {
    G: 'Glossy',
    T: 'Transparent',
    M: 'Matte',
    SM: 'Semi-matte',
    A: 'Art',
};

/** Hue / base for tone digit 0–9 */
const TONE_HSL: Record<number, { h: number; s: number; lBase: number }> = {
    1: { h: 48, s: 92, lBase: 52 },   // yellow
    2: { h: 330, s: 78, lBase: 58 },  // pink
    3: { h: 12, s: 88, lBase: 52 },   // orange / red
    4: { h: 142, s: 70, lBase: 42 },  // green
    5: { h: 175, s: 72, lBase: 40 },  // teal
    6: { h: 217, s: 84, lBase: 52 },  // blue
    7: { h: 280, s: 72, lBase: 52 },  // purple
    8: { h: 28, s: 62, lBase: 40 },   // brown
    9: { h: 220, s: 10, lBase: 42 },  // gray / black
    0: { h: 40, s: 8, lBase: 88 },    // white
};

function clamp(n: number, min: number, max: number) {
    return Math.min(max, Math.max(min, n));
}

function hslToHex(h: number, s: number, l: number): string {
    const sat = clamp(s, 0, 100) / 100;
    const light = clamp(l, 0, 100) / 100;
    const a = sat * Math.min(light, 1 - light);
    const f = (n: number) => {
        const k = (n + h / 30) % 12;
        const color = light - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
        return Math.round(255 * color)
            .toString(16)
            .padStart(2, '0');
    };
    return `#${f(0)}${f(8)}${f(4)}`;
}

function relativeLuminance(hex: string): number {
    const raw = hex.replace('#', '');
    if (raw.length !== 6) return 0.5;
    const toLin = (c: number) => {
        const v = c / 255;
        return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    const r = toLin(parseInt(raw.slice(0, 2), 16));
    const g = toLin(parseInt(raw.slice(2, 4), 16));
    const b = toLin(parseInt(raw.slice(4, 6), 16));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function parseGlazeCode(code: string | null | undefined): ParsedGlazeCode {
    const raw = String(code || '').trim().toUpperCase();
    if (!raw || raw === '(UNKNOWN)' || raw === '(NONE)') {
        return { type: 'unknown', tone: null, intensity: null };
    }

    let type: GlazeTypeCode = 'unknown';
    let digits = '';

    if (raw.startsWith('SM') && /^\d/.test(raw.slice(2))) {
        type = 'SM';
        digits = raw.slice(2);
    } else if (/^[GTMA]\d/.test(raw)) {
        type = raw[0] as GlazeTypeCode;
        digits = raw.slice(1);
    } else {
        const m = raw.match(/^([A-Z]{1,2})(\d.*)$/);
        if (m) {
            digits = m[2];
            if (m[1] === 'SM') type = 'SM';
            else if ('GTMA'.includes(m[1])) type = m[1] as GlazeTypeCode;
        }
    }

    if (!digits) return { type, tone: null, intensity: null };

    const tone = Number(digits[0]);
    if (!Number.isFinite(tone)) return { type, tone: null, intensity: null };

    const intensityRaw = digits.slice(1, 3);
    const intensity = intensityRaw.length
        ? Number(intensityRaw.padEnd(2, '0'))
        : null;

    return {
        type,
        tone: tone >= 0 && tone <= 9 ? tone : null,
        intensity: intensity != null && Number.isFinite(intensity) ? clamp(intensity, 0, 99) : null,
    };
}

export function glazeTypeLabel(type: GlazeTypeCode): string {
    if (type === 'unknown') return 'Unknown';
    return TYPE_LABEL[type];
}

/** Split combo keys like G1046/G2193 (up to 3). */
export function splitGlazeParts(code: string | null | undefined): string[] {
    return String(code || '')
        .split('/')
        .map((p) => p.trim().toUpperCase())
        .filter(Boolean);
}

export function isMultiGlaze(code: string | null | undefined): boolean {
    return splitGlazeParts(code).length > 1;
}

function singleGlazeTrendColor(code: string, opts?: { darkBg?: boolean }): string {
    const parsed = parseGlazeCode(code);
    if (parsed.tone == null) {
        // stable fallback from code chars (unmatched / non-standard codes)
        let hash = 0;
        for (const ch of String(code || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
        const hues = [48, 330, 12, 142, 175, 217, 280, 28, 220, 200];
        return hslToHex(hues[hash % hues.length], 65, opts?.darkBg ? 58 : 46);
    }

    const base = TONE_HSL[parsed.tone] || TONE_HSL[9];
    const intensity = parsed.intensity ?? 40;
    // 00 → light, 99 → dark (delta up to ±22 lightness)
    const delta = ((intensity - 50) / 50) * 22;
    let lightness = base.lBase - delta;
    let saturation = base.s;

    if (parsed.tone === 0) {
        // white family: keep readable on charts
        lightness = clamp(92 - intensity * 0.35, 62, 92);
        saturation = opts?.darkBg ? 12 : 6;
        if (opts?.darkBg && lightness > 78) lightness = 78;
    } else if (parsed.tone === 9) {
        lightness = clamp(62 - intensity * 0.45, 16, 68);
        saturation = 8;
    }

    lightness = clamp(lightness, 18, 88);
    // Ensure stroke pops on dark dashboards
    if (opts?.darkBg && lightness > 72 && parsed.tone !== 0) {
        lightness = 68;
    }

    return hslToHex(base.h, saturation, lightness);
}

/** Per-part colors for combo glazes (chip stripes). */
export function glazePartColors(code: string, opts?: { darkBg?: boolean }): string[] {
    const parts = splitGlazeParts(code);
    if (!parts.length) return [singleGlazeTrendColor(code, opts)];
    return parts.map((p) => singleGlazeTrendColor(p, opts));
}

/**
 * Chart/stroke color from glaze code.
 * Single: tone + intensity. Combo (G1046/G2193): blend of parts — visually distinct via dashed stroke in UI.
 */
export function glazeTrendColor(code: string, opts?: { darkBg?: boolean }): string {
    const parts = splitGlazeParts(code);
    if (parts.length <= 1) return singleGlazeTrendColor(parts[0] || code, opts);

    // Blend first two (or three) part hues into one stroke color for the combo series
    const hexes = parts.map((p) => singleGlazeTrendColor(p, opts));
    const toRgb = (hex: string) => {
        const h = hex.replace('#', '');
        return {
            r: parseInt(h.slice(0, 2), 16) || 0,
            g: parseInt(h.slice(2, 4), 16) || 0,
            b: parseInt(h.slice(4, 6), 16) || 0,
        };
    };
    const rgbs = hexes.map(toRgb);
    const n = rgbs.length;
    const r = Math.round(rgbs.reduce((s, c) => s + c.r, 0) / n);
    const g = Math.round(rgbs.reduce((s, c) => s + c.g, 0) / n);
    const b = Math.round(rgbs.reduce((s, c) => s + c.b, 0) / n);
    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

/** Dashed stroke for multi-glaze series so they read apart from single codes. */
export function glazeTrendDash(code: string): string | undefined {
    const n = splitGlazeParts(code).length;
    if (n <= 1) return undefined;
    if (n === 2) return '7 4';
    return '3 3 8 3';
}

/** Chip / label text over a glaze swatch */
export function glazeContrastText(bgHex: string): string {
    return relativeLuminance(bgHex) > 0.55 ? '#1f2937' : '#ffffff';
}

export function glazeToneName(tone: number | null): string {
    switch (tone) {
        case 1: return 'Yellow';
        case 2: return 'Pink';
        case 3: return 'Orange/Red';
        case 4: return 'Green';
        case 5: return 'Teal';
        case 6: return 'Blue';
        case 7: return 'Purple';
        case 8: return 'Brown';
        case 9: return 'Gray/Black';
        case 0: return 'White';
        default: return '—';
    }
}
