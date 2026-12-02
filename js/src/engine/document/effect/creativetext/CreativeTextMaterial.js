/*
 * paint.js, an unofficial JavaScript port of Paint.NET 3.36.7
 *
 * Original Paint.NET source:
 * Copyright (C) dotPDN LLC, Rick Brewster, and contributors.
 *
 * JavaScript port and port-specific changes:
 * Copyright (C) 2024-present LabyStudio.
 * https://github.com/LabyStudio
 *
 * The interface design and behavior target Paint.NET 5.2+.
 * Licensed under LICENSE.md. See NOTICE.md for full attribution.
 */

// Original procedural replacements for the 278 x 278 PNG textures embedded in
// the Creative Text Pro plugin (Copper.png, Rust1.png, Marble-1.png ...).
// The plugin's bitmaps are not available to this port, so each preset of
// CreativeTextPreset names a material family here and its colors; the images
// are generated deterministically, tile seamlessly (every lattice wraps) and
// are cached per preset. They are similar in character to the plugin's
// textures (same material, colors and rough scale), not copies of them.
class CreativeTextMaterial {

    static SIZE = 278;
    static cache = new Map();

    // The RGBA ImageData of a preset's texture.
    static texture(preset) {
        let image = this.cache.get(preset.key);
        if (image === undefined) {
            image = this.build(preset);
            this.cache.set(preset.key, image);
        }
        return image;
    }

    static build(preset) {
        const size = this.SIZE;
        const image = new ImageData(size, size);
        const make = this[preset.family];
        const prepared = typeof this[preset.family + "Prepare"] === "function"
            ? this[preset.family + "Prepare"](preset)
            : null;
        for (let y = 0; y < size; ++y) {
            for (let x = 0; x < size; ++x) {
                const color = make.call(this, x / size, y / size, preset, prepared);
                const offset = (y * size + x) * 4;
                image.data[offset] = Math.round(color[0]);
                image.data[offset + 1] = Math.round(color[1]);
                image.data[offset + 2] = Math.round(color[2]);
                image.data[offset + 3] = color.length > 3 ? Math.round(color[3]) : 255;
            }
        }
        return image;
    }

    // Brightness grain shared by most metals and stones.
    static grain(u, v, seed) {
        return CreativeTextNoise.hash(Math.floor(u * this.SIZE), Math.floor(v * this.SIZE), seed + 900) - 0.5;
    }

    // Polished tube: bright bands across the material, slightly disturbed.
    static tube(u, v, p) {
        const n = CreativeTextNoise.fbm(u, v, 3, 3, p.seed);
        const s = 0.5 + 0.5 * Math.sin(2 * Math.PI * (p.bands * v + 0.25 * (n - 0.5)));
        return CreativeTextNoise.ramp(p.colors, s * 0.92 + this.grain(u, v, p.seed) * 0.06);
    }

    // Blotchy fractal surface (rough metal, rust, cement, mottled paint).
    static rough(u, v, p) {
        const n = CreativeTextNoise.fbm(u, v, p.frequency, p.octaves, p.seed);
        const t = 0.5 + (n - 0.5) * p.contrast + this.grain(u, v, p.seed) * 0.08;
        return CreativeTextNoise.ramp(p.colors, t);
    }

    // Hammered dimples lit from the upper left.
    static dimples(u, v, p) {
        const c = CreativeTextNoise.cells(u, v, p.cells, p.seed);
        const dome = 1 - CreativeTextNoise.smoothstep(0.1, 0.6, c.d1);
        const lit = Math.max(-1, Math.min(1, (c.dx + c.dy) * 1.6)) * dome;
        const seam = 1 - CreativeTextNoise.smoothstep(0.02, 0.12, c.d2 - c.d1);
        const t = 0.52 + 0.4 * lit + (c.id - 0.5) * 0.12 - 0.18 * seam + this.grain(u, v, p.seed) * 0.05;
        return CreativeTextNoise.ramp(p.colors, t);
    }

    // Brushed sheet: long horizontal streaks.
    static brushed(u, v, p) {
        const n = CreativeTextNoise.fbm(u, v, p.frequency, 3, p.seed, 1, 24);
        const sheen = 0.5 + 0.5 * Math.sin(2 * Math.PI * (v + 0.2 * n));
        const t = 0.5 + (n - 0.5) * 1.3 + (sheen - 0.5) * 0.25 + this.grain(u, v, p.seed) * 0.1;
        return CreativeTextNoise.ramp(p.colors, t);
    }

    // Fine dots over a soft base (glitter, concrete, stipple).
    static speckle(u, v, p) {
        const n = CreativeTextNoise.fbm(u, v, 4, 3, p.seed);
        let t = 0.5 + (n - 0.5) * (p.rough ? 0.9 : 0.35) + this.grain(u, v, p.seed) * 0.06;
        const c = CreativeTextNoise.cells(u, v, 70, p.seed + 5);
        if (c.id < p.density && c.d1 < 0.3) {
            t = c.id < p.density * 0.5 ? 0.04 : 0.99;
        }
        return CreativeTextNoise.ramp(p.colors, t);
    }

    // Crumpled foil: ridged noise.
    static crinkle(u, v, p) {
        const n = CreativeTextNoise.fbm(u, v, 6, 4, p.seed);
        const ridge = 1 - Math.abs(2 * n - 1);
        const c = CreativeTextNoise.cells(u, v, 14, p.seed + 3);
        const t = 0.15 + 0.85 * Math.pow(ridge, 2) * 0.9 + (c.id - 0.5) * 0.18;
        return CreativeTextNoise.ramp(p.colors, t);
    }

    // Vertical rust streaks.
    static streaks(u, v, p) {
        const n = CreativeTextNoise.fbm(u, v, p.frequency, 4, p.seed, 1, 0.125);
        const drip = CreativeTextNoise.value(u, v, 32, 2, p.seed + 7);
        const t = 0.45 + (n - 0.5) * 1.5 + (drip - 0.5) * 0.4 + this.grain(u, v, p.seed) * 0.08;
        return CreativeTextNoise.ramp(p.colors, t);
    }

    // Tread plate: alternating raised diamonds (lugs) on a dark base.
    static plate(u, v, p) {
        const count = 8;
        const x = u * count;
        const y = v * count;
        const i = Math.floor(x);
        const j = Math.floor(y);
        const fx = (x - i) * 2 - 1;
        const fy = (y - j) * 2 - 1;
        const flip = (i + j) % 2 === 0 ? 1 : -1;
        const along = (fx + flip * fy) * Math.SQRT1_2;
        const across = (fx - flip * fy) * Math.SQRT1_2;
        const d = Math.hypot(along / 0.88, across / 0.3);
        let t = 0.18 + this.grain(u, v, p.seed) * 0.05;
        if (d < 1) {
            const ridge = 1 - d;
            t = 0.55 + 0.4 * Math.min(1, ridge * 3) * (0.6 + 0.4 * (across < 0 ? 1 : -0.4)) + 0.05 * across;
        }
        let color = CreativeTextNoise.ramp(p.colors, t);
        if (p.rust) {
            const n = CreativeTextNoise.fbm(u, v, 5, 4, p.seed + 31);
            const amount = CreativeTextNoise.smoothstep(0.42, 0.62, n) * 0.85;
            const rust = CreativeTextNoise.ramp([[70, 34, 16], [150, 72, 28], [206, 120, 52]],
                0.35 + t * 0.6 + (n - 0.5));
            color = CreativeTextNoise.mix(color, rust, amount);
        }
        return color;
    }

    // Spangled zinc: flat crystals of random brightness.
    static spangle(u, v, p) {
        const c = CreativeTextNoise.cells(u, v, p.cells * 4, p.seed);
        const seam = 1 - CreativeTextNoise.smoothstep(0.02, 0.1, c.d2 - c.d1);
        const t = 0.25 + 0.7 * c.id - 0.2 * seam + this.grain(u, v, p.seed) * 0.08;
        return CreativeTextNoise.ramp(p.colors, t);
    }

    // Translucent glass with diagonal refraction bands.
    static glass(u, v, p) {
        const n = CreativeTextNoise.fbm(u, v, 3, 3, p.seed);
        const s = 0.5 + 0.5 * Math.sin(2 * Math.PI * (p.bands * (u + v) + 0.6 * (n - 0.5)));
        const color = CreativeTextNoise.ramp(p.colors, 0.25 + 0.7 * s * s);
        return [color[0], color[1], color[2], p.alpha * (0.8 + 0.2 * n)];
    }

    // Granite: base color with dark and light grains.
    static granite(u, v, p) {
        const n = CreativeTextNoise.fbm(u, v, 6, 3, p.seed);
        let color = p.colors[0].map(channel => channel * (0.8 + 0.4 * n));
        const c = CreativeTextNoise.cells(u, v, 64, p.seed + 11);
        if (c.d1 < 0.42) {
            if (c.id < 0.3) {
                color = CreativeTextNoise.mix(color, p.colors[1], 0.85);
            } else if (c.id < 0.52) {
                color = CreativeTextNoise.mix(color, p.colors[2], 0.8);
            }
        }
        const g = this.grain(u, v, p.seed) * 24;
        return [color[0] + g, color[1] + g, color[2] + g];
    }

    // Cracked stone slabs with dark joints.
    static cracked(u, v, p) {
        const n = CreativeTextNoise.fbm(u, v, 5, 5, p.seed);
        const c = CreativeTextNoise.cells(u, v, 5, p.seed + 2);
        const crack = 1 - CreativeTextNoise.smoothstep(0.03, 0.13, c.d2 - c.d1 + (n - 0.5) * 0.1);
        const t = 0.2 + 0.7 * n + (c.id - 0.5) * 0.25;
        const color = CreativeTextNoise.mix(CreativeTextNoise.mix(p.colors[1], p.colors[0], Math.min(1, t * 1.2)),
            p.colors[2], Math.max(0, t - 0.7) * 1.5);
        return CreativeTextNoise.mix(color, p.colors[1], crack * 0.9);
    }

    // Marble: soft base with thin turbulent veins.
    static marble(u, v, p) {
        const warp = CreativeTextNoise.fbm(u, v, 3, 5, p.seed);
        const base = CreativeTextNoise.mix(p.colors[0], p.colors[1],
            CreativeTextNoise.fbm(u, v, 4, 4, p.seed + 5) * 0.8);
        const s = 1 - Math.abs(Math.sin(2 * Math.PI * (2 * u + v + 1.6 * warp)));
        const fine = 1 - Math.abs(Math.sin(2 * Math.PI * (5 * u - 3 * v + 3 * warp)));
        const vein = Math.min(1, Math.pow(s, 14) * 0.95 + Math.pow(fine, 22) * 0.45);
        return CreativeTextNoise.mix(base, p.colors[2], vein);
    }

    // Wood: warped growth rings with fine fibres.
    static wood(u, v, p) {
        const warp = CreativeTextNoise.fbm(u, v, 2, 4, p.seed);
        const phase = u * p.rings + 1.4 * (warp - 0.5);
        const ring = 0.5 + 0.5 * Math.sin(2 * Math.PI * phase);
        const fibre = CreativeTextNoise.value(u, v, 40, 3, p.seed + 3);
        const t = 0.35 + 0.45 * ring * ring + (fibre - 0.5) * 0.35;
        return CreativeTextNoise.mix(p.colors[0], p.colors[1], Math.max(0, Math.min(1, t)));
    }

    // Leopard rosettes: a dark broken ring around a darker golden center.
    static rosettes(u, v, p) {
        const n = CreativeTextNoise.fbm(u, v, 12, 2, p.seed);
        const base = CreativeTextNoise.mix(p.colors[0], p.colors[2], CreativeTextNoise.fbm(u, v, 4, 3, p.seed + 4) * 0.5);
        const c = CreativeTextNoise.cells(u, v, p.cells, p.seed);
        const r = c.d1 + (n - 0.5) * 0.3;
        if (c.id < 0.2) {
            return CreativeTextNoise.mix(base, p.colors[1], 1 - CreativeTextNoise.smoothstep(0.1, 0.18, r));
        }
        const ring = CreativeTextNoise.smoothstep(0.16, 0.2, r) * (1 - CreativeTextNoise.smoothstep(0.32, 0.38, r));
        const inner = 1 - CreativeTextNoise.smoothstep(0.14, 0.2, r);
        const filled = CreativeTextNoise.mix(base, p.colors[2], inner * 0.8);
        return CreativeTextNoise.mix(filled, p.colors[1], ring);
    }

    // Warped bold stripes (tiger, zebra).
    static stripes(u, v, p) {
        const warp = CreativeTextNoise.fbm(u, v, 3, 3, p.seed);
        const wobble = CreativeTextNoise.fbm(u, v, 9, 2, p.seed + 8);
        const s = Math.sin(2 * Math.PI * (p.count * u + 1.5 * (warp - 0.5))) + (wobble - 0.5) * 0.8;
        const dark = CreativeTextNoise.smoothstep(p.edge - 0.12, p.edge + 0.12, s);
        const color = CreativeTextNoise.mix(p.colors[0], p.colors[1], dark);
        const g = this.grain(u, v, p.seed) * 14;
        return [color[0] + g, color[1] + g, color[2] + g];
    }

    // Overlapping scales in staggered rows (snakeskin).
    static scales(u, v, p) {
        const rows = p.rows;
        const y = v * rows;
        const row = Math.floor(y);
        const x = u * rows + (row % 2) * 0.5;
        const fx = x - Math.floor(x);
        const fy = y - row;
        const d = Math.hypot(fx - 0.5, (fy - 0.4) * 0.9);
        const body = 1 - CreativeTextNoise.smoothstep(0.3, 0.56, d);
        let base = p.colors[0];
        if (p.diamonds) {
            const m = 0.5 + 0.5 * Math.cos(2 * Math.PI * 2 * u) * Math.cos(2 * Math.PI * 2 * v);
            base = CreativeTextNoise.mix(p.colors[0], p.colors[2], CreativeTextNoise.smoothstep(0.35, 0.75, m));
        }
        const lit = 0.75 + 0.35 * body * (1 - fy) + this.grain(u, v, p.seed) * 0.12;
        const shaded = base.map(channel => channel * lit);
        return CreativeTextNoise.mix(p.colors[1], shaded, body * 0.92 + 0.08);
    }

    // Turtle shell plates with dark seams and growth rings.
    static plates(u, v, p) {
        const c = CreativeTextNoise.cells(u, v, p.cells, p.seed);
        const seam = 1 - CreativeTextNoise.smoothstep(0.03, 0.15, c.d2 - c.d1);
        const base = CreativeTextNoise.mix(p.colors[0], p.colors[2], c.id * 0.75);
        const growth = 0.86 + 0.14 * Math.sin(c.d1 * 40);
        const shaded = base.map(channel => channel * growth);
        return CreativeTextNoise.mix(shaded, p.colors[1], seam * 0.9);
    }

    // Tortoise shell: amber with dark and brown blotches.
    static blotches(u, v, p) {
        const a = CreativeTextNoise.fbm(u, v, 4, 4, p.seed);
        const b = CreativeTextNoise.fbm(u, v, 6, 3, p.seed + 9);
        let color = CreativeTextNoise.mix(p.colors[0], p.colors[2], CreativeTextNoise.smoothstep(0.45, 0.66, b) * 0.75);
        color = CreativeTextNoise.mix(color, p.colors[1], CreativeTextNoise.smoothstep(0.54, 0.68, a));
        const g = this.grain(u, v, p.seed) * 10;
        return [color[0] + g, color[1] + g, color[2] + g];
    }

    // Blood splatter: red blobs and droplets on a transparent ground.
    static splatterPrepare(p) {
        const blobs = [];
        for (let index = 0; index < 160; ++index) {
            const big = index < 22;
            blobs.push({
                x: CreativeTextNoise.hash(index, 1, p.seed),
                y: CreativeTextNoise.hash(index, 2, p.seed),
                radius: (big ? 0.04 + 0.06 * CreativeTextNoise.hash(index, 3, p.seed)
                    : 0.004 + 0.012 * CreativeTextNoise.hash(index, 3, p.seed)),
                phase: CreativeTextNoise.hash(index, 4, p.seed) * 6.28,
                shade: CreativeTextNoise.hash(index, 5, p.seed)
            });
        }
        return blobs;
    }

    static splatter(u, v, p, blobs) {
        let best = 0;
        let shade = 0;
        for (const blob of blobs) {
            // Signed offsets on the wrapped tile, so a blob crossing the edge stays whole.
            let sx = u - blob.x;
            let sy = v - blob.y;
            sx -= Math.round(sx);
            sy -= Math.round(sy);
            const dx = Math.abs(sx);
            const dy = Math.abs(sy);
            if (dx < blob.radius * 1.6 && dy < blob.radius * 1.6) {
                const angle = Math.atan2(sy, sx);
                const radius = blob.radius * (1 + 0.28 * Math.sin(5 * angle + blob.phase));
                const cover = 1 - CreativeTextNoise.smoothstep(radius - 0.0025, radius + 0.0025, Math.hypot(dx, dy));
                if (cover > best) {
                    best = cover;
                    shade = blob.shade;
                }
            }
        }
        const color = CreativeTextNoise.mix(p.colors[0], p.colors[1], shade);
        return [color[0], color[1], color[2], 255 * best];
    }

    // Diagonal red and white stripes with a rounded shading.
    static candy(u, v, p) {
        const s = Math.sin(2 * Math.PI * p.count * (u + v));
        const red = CreativeTextNoise.smoothstep(-0.1, 0.1, s);
        const color = CreativeTextNoise.mix(p.colors[1], p.colors[0], red);
        const shade = 0.88 + 0.12 * Math.cos(2 * Math.PI * p.count * (u + v));
        return color.map(channel => channel * shade);
    }

    // Peppermint pinwheels in a 2 x 2 arrangement.
    static pinwheel(u, v, p) {
        const lu = (u * 2) % 1 - 0.5;
        const lv = (v * 2) % 1 - 0.5;
        const r = Math.hypot(lu, lv);
        const swirl = Math.atan2(lv, lu) + 7 * r;
        const s = Math.sin(p.wedges * swirl);
        const red = r > 0.46 ? 1 : CreativeTextNoise.smoothstep(-0.12, 0.12, s);
        return CreativeTextNoise.mix(p.colors[1], p.colors[0], red);
    }

    // Checkerboard with a slight bevel.
    static check(u, v, p) {
        const x = u * p.count;
        const y = v * p.count;
        const dark = (Math.floor(x) + Math.floor(y)) % 2 === 0;
        const edge = Math.min(x - Math.floor(x), Math.floor(x) + 1 - x, y - Math.floor(y), Math.floor(y) + 1 - y);
        const bevel = 0.9 + 0.1 * CreativeTextNoise.smoothstep(0, 0.12, edge);
        return (dark ? p.colors[0] : p.colors[1]).map(channel => channel * bevel);
    }
}
