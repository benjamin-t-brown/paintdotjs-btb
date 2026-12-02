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

// Creative Text Pro's surface stage (CreativeTextProEffectPlugin.Render, the
// part after the lighting): the embossed gray relief is combined with the
// chosen texture and the Add color / hue / saturation adjustments. It works on
// plain arrays (relief gray, output alpha), so it can be tested with a small
// raster without the text or lighting stages.
class CreativeTextSurface {

    // Paint.NET blend operators for an opaque bottom layer (the relief always
    // has alpha 255): bottom l, top r, both 0..255.
    static BLEND = {
        overlay: (l, r) => l < 128 ? 2 * l * r / 255 : 255 - 2 * (255 - l) * (255 - r) / 255,
        multiply: (l, r) => l * r / 255,
        difference: (l, r) => Math.abs(l - r),
        lighten: (l, r) => Math.max(l, r),
        screen: (l, r) => l + r - l * r / 255,
        colorBurn: (l, r) => r === 0 ? 0 : Math.max(0, 255 - (255 - l) * 255 / r)
    };

    // relief: one gray byte per pixel; alpha: one output alpha per pixel.
    // values: variation (preset key), variationPct, rotate, zoom, addColor,
    // colorAdjust, satAdjust. clipboard: ImageData or null.
    static apply(relief, alpha, width, height, values, clipboard) {
        const preset = CreativeTextPreset.byKey(values.variation);
        const index = preset.index;
        const amount = Number(values.variationPct) / 100;
        const zoom = 1 / (Number(values.zoom) || 1);
        const rotate = Boolean(values.rotate);
        const output = new ImageData(width, height);
        const data = output.data;

        const needColorAdded = Boolean(values.addColor) && CreativeTextPreset.ADD_COLOR.includes(index);
        const needHueAdjust = needColorAdded || (index > 5 && index !== 6 && index !== 13);
        const needSatAdjust = needColorAdded || needHueAdjust || index === 6 || index === 13;
        const hue = needHueAdjust ? Number(values.colorAdjust) : 0;
        const saturation = needSatAdjust ? Number(values.satAdjust) : 100;

        let texture = null;
        if (preset.mode === "texture") {
            texture = CreativeTextMaterial.texture(preset);
        } else if (preset.mode === "clipboard") {
            texture = clipboard;
        }
        const blend = preset.mode === "blend" ? this.BLEND[preset.blend] : null;
        const burnAlpha = Math.trunc(255 * amount);
        const sample = [0, 0, 0, 0];
        const turn = preset.turn === true;

        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                const pixel = y * width + x;
                const offset = pixel * 4;
                const gray = relief[pixel];
                let red = gray;
                let green = gray;
                let blue = gray;
                if (blend !== null) {
                    // The inverse of the relief at the amount, blended over it.
                    const top = 255 - gray;
                    const a = burnAlpha / 255;
                    const mixed = gray + (blend(gray, top) - gray) * a;
                    red = mixed;
                    green = mixed;
                    blue = mixed;
                } else if (preset.mode === "burn") {
                    const a = burnAlpha / 255;
                    const burn = this.BLEND.colorBurn;
                    red = gray + (burn(gray, preset.color[0]) - gray) * a;
                    green = gray + (burn(gray, preset.color[1]) - gray) * a;
                    blue = gray + (burn(gray, preset.color[2]) - gray) * a;
                } else if (texture !== null) {
                    let sx = x * zoom;
                    let sy = y * zoom;
                    if (rotate) {
                        sx = turn ? -y * zoom : y * zoom;
                        sy = x * zoom;
                    }
                    this.sampleWrapped(texture, sx, sy, sample);
                    const a = Math.trunc(sample[3] * amount) / 255;
                    const overlay = this.BLEND.overlay;
                    red = gray + (overlay(gray, sample[0]) - gray) * a;
                    green = gray + (overlay(gray, sample[1]) - gray) * a;
                    blue = gray + (overlay(gray, sample[2]) - gray) * a;
                }
                red = Math.max(0, Math.min(255, Math.round(red)));
                green = Math.max(0, Math.min(255, Math.round(green)));
                blue = Math.max(0, Math.min(255, Math.round(blue)));
                if (needColorAdded) {
                    [red, green, blue] = BitmapEffectEngine.paintNetSepia(red, green, blue);
                }
                if (hue !== 0 || saturation !== 100) {
                    [red, green, blue] = this.adjustHueSaturation(red, green, blue, hue, saturation);
                }
                data[offset] = red;
                data[offset + 1] = green;
                data[offset + 2] = blue;
                data[offset + 3] = alpha[pixel];
            }
        }
        return output;
    }

    // Bilinear sample of an ImageData that wraps at its edges (the plugin's
    // GetBilinearSampleWrapped); color channels are weighted by alpha. The
    // result is written to out as [r, g, b, a].
    static sampleWrapped(image, x, y, out) {
        const width = image.width;
        const height = image.height;
        const x0 = Math.floor(x);
        const y0 = Math.floor(y);
        const fx = x - x0;
        const fy = y - y0;
        const ax = ((x0 % width) + width) % width;
        const bx = (ax + 1) % width;
        const ay = ((y0 % height) + height) % height;
        const by = (ay + 1) % height;
        const data = image.data;
        const offsets = [(ay * width + ax) * 4, (ay * width + bx) * 4, (by * width + ax) * 4, (by * width + bx) * 4];
        const weights = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy];
        let red = 0;
        let green = 0;
        let blue = 0;
        let alpha = 0;
        for (let corner = 0; corner < 4; ++corner) {
            const weight = weights[corner] * data[offsets[corner] + 3];
            red += weight * data[offsets[corner]];
            green += weight * data[offsets[corner] + 1];
            blue += weight * data[offsets[corner] + 2];
            alpha += weight;
        }
        if (alpha > 0) {
            out[0] = red / alpha;
            out[1] = green / alpha;
            out[2] = blue / alpha;
        } else {
            out[0] = 0;
            out[1] = 0;
            out[2] = 0;
        }
        out[3] = alpha;
    }

    // Hue / Saturation adjustment (the host's Hue / Saturation: saturation
    // percent 0..200 scales the distance from the byte intensity, then the
    // hue turns by degrees). Neutral values (0, 100) leave the color alone.
    static adjustHueSaturation(r, g, b, hueDelta, saturationPercent) {
        const factor = saturationPercent / 100;
        const intensity = (7471 * b + 38470 * g + 19595 * r) >> 16;
        const scale = channel => Math.max(0, Math.min(255, intensity + (channel - intensity) * factor));
        const red = scale(r) / 255;
        const green = scale(g) / 255;
        const blue = scale(b) / 255;
        const max = Math.max(red, green, blue);
        const delta = max - Math.min(red, green, blue);
        if (delta === 0 || hueDelta === 0) {
            return [Math.round(red * 255), Math.round(green * 255), Math.round(blue * 255)];
        }
        let hue;
        if (max === red) {
            hue = (green - blue) / delta;
        } else if (max === green) {
            hue = 2 + (blue - red) / delta;
        } else {
            hue = 4 + (red - green) / delta;
        }
        hue = (((hue * 60 + hueDelta) % 360) + 360) % 360 / 60;
        const saturation = delta / max;
        const sector = Math.floor(hue);
        const fraction = hue - sector;
        const p = max * (1 - saturation);
        const q = max * (1 - saturation * fraction);
        const t = max * (1 - saturation * (1 - fraction));
        const table = [[max, t, p], [q, max, p], [p, max, t], [p, q, max], [t, p, max], [max, p, q]];
        const result = table[sector % 6];
        return [Math.round(result[0] * 255), Math.round(result[1] * 255), Math.round(result[2] * 255)];
    }
}
