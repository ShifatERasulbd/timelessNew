/**
 * "Realistic (CMYK)" colour mode for the mockups: a soft proof of the design as printing inks can
 * reproduce it. Screens show colours (vivid greens, electric blues, neon pinks) that CMYK inks
 * can't reach; this pulls them in the way a print proof does, so the mockup doesn't promise a
 * brighter print than the customer will get. Neutrals and soft colours are left as they are.
 */

// The most saturated colour of each hue (every 30°, from red) and roughly how it proofs on
// coated CMYK (relative colorimetric, as in a typical print soft proof).
const PROOFED_HUES = [
    [237, 28, 36], // 0° red
    [247, 148, 29], // 30° orange
    [255, 242, 0], // 60° yellow
    [141, 198, 63], // 90° chartreuse
    [0, 166, 81], // 120° green
    [0, 168, 132], // 150° spring green
    [0, 174, 239], // 180° cyan
    [0, 114, 188], // 210° azure
    [46, 49, 146], // 240° blue
    [102, 45, 145], // 270° violet
    [236, 0, 140], // 300° magenta
    [237, 20, 91], // 330° rose
].map((rgb) => rgb.map((value) => value / 255));

// Below this chroma (max - min channel) a colour is in gamut and stays as it is; the proof
// reaches full strength for fully saturated colours.
const IN_GAMUT_CHROMA = 0.2;
// The deepest black inks lay down on fabric is not quite screen black.
const INK_BLACK_LIFT = 0.05;

const smoothstep = (edge0, edge1, value) => {
    const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
};

/** One colour (0..1 channels) as it would print. */
function proofColour(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const chroma = max - min;
    let outR = r;
    let outG = g;
    let outB = b;

    if (chroma > 0.02) {
        // The pure colour of this hue (one channel 1, one 0) and how it proofs.
        const pure = [(r - min) / chroma, (g - min) / chroma, (b - min) / chroma];
        let hue;
        if (max === r) hue = ((g - b) / chroma + 6) % 6;
        else if (max === g) hue = (b - r) / chroma + 2;
        else hue = (r - g) / chroma + 4;
        const position = (hue * 2) % 12; // index into PROOFED_HUES (30° steps)
        const index = Math.floor(position);
        const t = position - index;
        const from = PROOFED_HUES[index];
        const to = PROOFED_HUES[(index + 1) % 12];

        // The colour is `min + chroma * pure`: moving `pure` towards its proof moves the colour
        // by `chroma` times as much, weighted by how far out of gamut it is.
        const strength = chroma * smoothstep(IN_GAMUT_CHROMA, 1, chroma);
        outR += (from[0] + (to[0] - from[0]) * t - pure[0]) * strength;
        outG += (from[1] + (to[1] - from[1]) * t - pure[1]) * strength;
        outB += (from[2] + (to[2] - from[2]) * t - pure[2]) * strength;
    }

    // Deep shadows lift a little: ink black is a very dark grey, not screen black.
    const luminance = 0.299 * outR + 0.587 * outG + 0.114 * outB;
    const lift = INK_BLACK_LIFT * (1 - luminance) ** 4;
    return [outR + lift, outG + lift, outB + lift];
}

// The proof only depends on the colour: a 32-step 3D table, interpolated, keeps it fast on
// multi-megapixel design layers.
const STEPS = 32;
let table = null;
function proofTable() {
    if (table) return table;
    table = new Float32Array(STEPS * STEPS * STEPS * 3);
    let o = 0;
    for (let ri = 0; ri < STEPS; ri += 1) {
        for (let gi = 0; gi < STEPS; gi += 1) {
            for (let bi = 0; bi < STEPS; bi += 1) {
                const [r, g, b] = proofColour(ri / (STEPS - 1), gi / (STEPS - 1), bi / (STEPS - 1));
                table[o] = r;
                table[o + 1] = g;
                table[o + 2] = b;
                o += 3;
            }
        }
    }
    return table;
}

/**
 * A copy of the design layer as it would print in CMYK. Transparent pixels are skipped; the
 * layer's transparency is kept.
 *
 * @param {HTMLCanvasElement} design
 * @returns {HTMLCanvasElement}
 */
export function proofDesign(design) {
    const { width, height } = design;
    const output = document.createElement('canvas');
    output.width = width;
    output.height = height;
    if (!width || !height) return output;

    const context = output.getContext('2d', { willReadFrequently: true });
    context.drawImage(design, 0, 0);
    const pixels = context.getImageData(0, 0, width, height);
    const data = pixels.data;
    const lut = proofTable();
    const scale = (STEPS - 1) / 255;
    const at = (r, g, b, channel) => lut[((r * STEPS + g) * STEPS + b) * 3 + channel];

    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 4) continue;

        // Trilinear interpolation in the table.
        const fr = data[i] * scale;
        const fg = data[i + 1] * scale;
        const fb = data[i + 2] * scale;
        const r0 = Math.min(STEPS - 2, Math.floor(fr));
        const g0 = Math.min(STEPS - 2, Math.floor(fg));
        const b0 = Math.min(STEPS - 2, Math.floor(fb));
        const tr = fr - r0;
        const tg = fg - g0;
        const tb = fb - b0;

        for (let c = 0; c < 3; c += 1) {
            const c00 = at(r0, g0, b0, c) + (at(r0 + 1, g0, b0, c) - at(r0, g0, b0, c)) * tr;
            const c10 = at(r0, g0 + 1, b0, c) + (at(r0 + 1, g0 + 1, b0, c) - at(r0, g0 + 1, b0, c)) * tr;
            const c01 = at(r0, g0, b0 + 1, c) + (at(r0 + 1, g0, b0 + 1, c) - at(r0, g0, b0 + 1, c)) * tr;
            const c11 = at(r0, g0 + 1, b0 + 1, c) + (at(r0 + 1, g0 + 1, b0 + 1, c) - at(r0, g0 + 1, b0 + 1, c)) * tr;
            const c0 = c00 + (c10 - c00) * tg;
            const c1 = c01 + (c11 - c01) * tg;
            data[i + c] = Math.round(Math.min(1, Math.max(0, c0 + (c1 - c0) * tb)) * 255);
        }
    }

    context.putImageData(pixels, 0, 0);
    return output;
}
