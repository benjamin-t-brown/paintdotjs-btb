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

// Deterministic, tileable noise for the procedural Creative Text Pro
// materials. Every function takes texture coordinates u and v in [0, 1) and an
// integer lattice size, and wraps the lattice, so a texture built from them
// repeats seamlessly when it is sampled with wrapped coordinates.
class CreativeTextNoise {

    // A hash of two lattice coordinates and a seed, in [0, 1).
    static hash(x, y, seed) {
        let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed + 1, 1442695041);
        h = Math.imul(h ^ (h >>> 13), 1274126177);
        h ^= h >>> 16;
        h = Math.imul(h, 2246822519);
        h ^= h >>> 13;
        return (h >>> 0) / 4294967296;
    }

    static wrap(value, size) {
        return ((value % size) + size) % size;
    }

    // Smooth value noise with a size x size lattice (anisotropic sizes allowed).
    static value(u, v, sizeX, sizeY, seed) {
        const x = u * sizeX;
        const y = v * sizeY;
        const x0 = Math.floor(x);
        const y0 = Math.floor(y);
        const fx = x - x0;
        const fy = y - y0;
        const sx = fx * fx * (3 - 2 * fx);
        const sy = fy * fy * (3 - 2 * fy);
        const ax = this.wrap(x0, sizeX);
        const bx = this.wrap(x0 + 1, sizeX);
        const ay = this.wrap(y0, sizeY);
        const by = this.wrap(y0 + 1, sizeY);
        const top = this.hash(ax, ay, seed) * (1 - sx) + this.hash(bx, ay, seed) * sx;
        const bottom = this.hash(ax, by, seed) * (1 - sx) + this.hash(bx, by, seed) * sx;
        return top * (1 - sy) + bottom * sy;
    }

    // Fractal sum of value noise, in [0, 1].
    static fbm(u, v, size, octaves, seed, stretchX = 1, stretchY = 1) {
        let total = 0;
        let amplitude = 1;
        let norm = 0;
        let lattice = size;
        for (let octave = 0; octave < octaves; ++octave) {
            total += amplitude * this.value(u, v, lattice * stretchX, lattice * stretchY, seed + octave * 17);
            norm += amplitude;
            amplitude *= 0.5;
            lattice *= 2;
        }
        return total / norm;
    }

    // Cellular noise on a wrapped size x size grid of jittered points:
    // distance to the nearest point (d1) and second nearest (d2) in cell
    // units, the nearest point's cell hash (id) and its offset from the
    // sample (dx, dy).
    static cells(u, v, size, seed) {
        const x = u * size;
        const y = v * size;
        const cx = Math.floor(x);
        const cy = Math.floor(y);
        let d1 = 1e9;
        let d2 = 1e9;
        let id = 0;
        let dx = 0;
        let dy = 0;
        for (let oy = -1; oy <= 1; ++oy) {
            for (let ox = -1; ox <= 1; ++ox) {
                const gx = cx + ox;
                const gy = cy + oy;
                const wx = this.wrap(gx, size);
                const wy = this.wrap(gy, size);
                const px = gx + 0.15 + 0.7 * this.hash(wx, wy, seed);
                const py = gy + 0.15 + 0.7 * this.hash(wx, wy, seed + 101);
                const distance = Math.hypot(px - x, py - y);
                if (distance < d1) {
                    d2 = d1;
                    d1 = distance;
                    id = this.hash(wx, wy, seed + 203);
                    dx = px - x;
                    dy = py - y;
                } else if (distance < d2) {
                    d2 = distance;
                }
            }
        }
        return {d1, d2, id, dx, dy};
    }

    static smoothstep(low, high, value) {
        const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
        return t * t * (3 - 2 * t);
    }

    static mix(a, b, t) {
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }

    // Three colors as a ramp: t 0 -> dark, 0.5 -> mid, 1 -> light.
    static ramp(colors, t) {
        const clamped = Math.max(0, Math.min(1, t));
        return clamped < 0.5
            ? this.mix(colors[0], colors[1], clamped * 2)
            : this.mix(colors[1], colors[2], clamped * 2 - 1);
    }
}
