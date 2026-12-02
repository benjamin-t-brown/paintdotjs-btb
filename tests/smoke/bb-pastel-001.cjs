// bb-pastel-001: Effects > Artistic > Pastel (after BoltBait's Pastel plugin).
// Level: real mouse clicks on Effects, the Artistic submenu, the entry and OK / Cancel; control values are typed into
// the dialog's number fields (page.fill). Pixels, history and selections go through the app API (page.evaluate).
// Part 1 calls BitmapEffectEngine.pastel directly on tiny fixtures and compares it with a model written in this file.
//
// The plugin (decompiled PastelEffectPlugin) renders, for Pastel Size S (1..8, default 3) and Roughness R (3..255,
// default 50): Paint.NET's Oil Painting (brush S, coarseness R) of the source, then per pixel the HSV filter
// hue -> nearest 10 degrees (ties to even), saturation kept, v -> min(1, v / 3 + 0.8), alpha kept.
// The model here derives, without reading production results:
//   - the Oil Painting circle (dx^2 + dy^2 <= ((2S + 1)^2 + 2) / 4), clipped at the image border,
//   - the intensity bucket floor(sum * bins / 768), bins = round(R / 255 * 252 + 4), the most frequent bucket wins
//     and the lowest bucket wins a tie, the result is the bucket's channel average truncated,
//   - the HSV filter with the standard sector formulas.
// Hand derived samples (no model): (200,0,0) -> (255,0,0); (64,0,0) -> (225,0,0); (30,60,200) -> (38,74,255);
// (200,150,0) -> (255,170,0) (hue 45 rounds to 40, not 50).
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);

    // ---- Part 1: direct engine calls on tiny fixtures. ----
    let direct = await app(() => {
        let result = {};
        let toImage = (width, height, pixels) => {
            let image = new ImageData(width, height);
            pixels.forEach((color, index) => {
                image.data[index * 4] = color[0];
                image.data[index * 4 + 1] = color[1];
                image.data[index * 4 + 2] = color[2];
                image.data[index * 4 + 3] = color.length > 3 ? color[3] : 255;
            });
            return image;
        };
        let at = (image, x, y) => Array.from(image.data.slice((y * image.width + x) * 4, (y * image.width + x) * 4 + 4));
        let uniform = color => toImage(3, 3, new Array(9).fill(color));

        let halfEven = value => {
            let floor = Math.floor(value);
            let fraction = value - floor;
            return fraction < .5 ? floor : fraction > .5 ? floor + 1 : (floor % 2 === 0 ? floor : floor + 1);
        };
        let modelFilter = c => {
            let r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
            let max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
            let s = max === 0 ? 0 : d / max;
            let v = Math.min(1, max / 3 + 0.8);
            if (s === 0) {
                return [1, 2, 3].map(() => Math.trunc(v * 255));
            }
            let h = max === r ? 60 * ((g - b) / d) : max === g ? 60 * (2 + (b - r) / d) : 60 * (4 + (r - g) / d);
            if (h < 0) {
                h += 360;
            }
            h = 10 * halfEven(h / 10) % 360;
            let chroma = v * s;
            let x = chroma * (1 - Math.abs((h / 60) % 2 - 1));
            let m = v - chroma;
            let rgb = [[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]][Math.floor(h / 60)];
            return rgb.map(value => Math.trunc((value + m) * 255));
        };
        // Model of the whole plugin on one image.
        let model = (image, size, roughness) => {
            let bins = Math.round(roughness / 255 * 252 + 4);
            let bucket = c => Math.min(bins - 1, Math.floor((c[0] + c[1] + c[2]) * bins / 768));
            let limit = ((2 * size + 1) ** 2 + 2) / 4;
            let out = new ImageData(image.width, image.height);
            for (let y = 0; y < image.height; ++y) {
                for (let x = 0; x < image.width; ++x) {
                    let groups = new Map();
                    for (let dy = -size; dy <= size; ++dy) {
                        for (let dx = -size; dx <= size; ++dx) {
                            let sx = x + dx, sy = y + dy;
                            if (dx * dx + dy * dy > limit || sx < 0 || sy < 0 || sx >= image.width || sy >= image.height) {
                                continue;
                            }
                            let c = at(image, sx, sy);
                            let b = bucket(c);
                            let group = groups.get(b) || {count: 0, sum: [0, 0, 0, 0]};
                            group.count += 1;
                            c.forEach((value, k) => {
                                group.sum[k] += value;
                            });
                            groups.set(b, group);
                        }
                    }
                    let best = null;
                    for (let b of Array.from(groups.keys()).sort((p, q) => p - q)) {
                        if (best === null || groups.get(b).count > groups.get(best).count) {
                            best = b;
                        }
                    }
                    let group = groups.get(best);
                    let avg = group.sum.map(total => Math.floor(total / group.count));
                    let f = modelFilter(avg);
                    out.data.set([f[0], f[1], f[2], avg[3]], (y * image.width + x) * 4);
                }
            }
            return out;
        };
        let worstDiff = (a, b) => {
            let worst = 0;
            for (let i = 0; i < a.data.length; ++i) {
                worst = Math.max(worst, Math.abs(a.data[i] - b.data[i]));
            }
            return worst;
        };
        let pastel = (image, size, roughness) => BitmapEffectEngine.pastel(image, image.width, image.height, {size, roughness});

        // 1a. Hand derived color samples on uniform 3 x 3 images, size 1, default roughness.
        result.red = at(pastel(uniform([200, 0, 0]), 1, 50), 1, 1);
        result.dark = at(pastel(uniform([64, 0, 0]), 1, 50), 1, 1);
        result.blue = at(pastel(uniform([30, 60, 200]), 1, 50), 1, 1);
        result.orange = at(pastel(uniform([200, 150, 0]), 1, 50), 1, 1);
        result.grays = [[250, 250, 250], [0, 0, 0], [100, 100, 100]].map(c => at(pastel(uniform(c), 1, 50), 1, 1));
        result.alpha = at(pastel(uniform([200, 0, 0, 77]), 1, 50), 1, 1);

        // 1b. Roughness: four (60,0,0) and five (70,0,0) pixels. 7 buckets at roughness 3 put them together (average
        //     65 -> 225), 256 buckets at roughness 255 separate them (the five (70,0,0) win -> 227).
        let mixed = toImage(3, 3, [[60, 0, 0], [70, 0, 0], [60, 0, 0], [70, 0, 0], [70, 0, 0], [70, 0, 0], [60, 0, 0], [70, 0, 0], [60, 0, 0]]);
        result.roughLow = at(pastel(mixed, 1, 3), 1, 1);
        result.roughHigh = at(pastel(mixed, 1, 255), 1, 1);

        // 1c. Fixture of palette colors with a tie block and clipped corner, against the model for several settings.
        let DARK = [64, 0, 0], GREEN = [0, 120, 0], BLUE = [30, 60, 200], ORANGE = [200, 150, 0], WHITE = [250, 250, 250];
        let palette = [DARK, GREEN, BLUE, ORANGE, WHITE];
        let W = 8, H = 6;
        let seed = 12345;
        let pixels = [];
        for (let i = 0; i < W * H; ++i) {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            pixels.push(palette[(seed >> 8) % palette.length]);
        }
        let put = (x, y, c) => {
            pixels[y * W + x] = c;
        };
        put(3, 1, DARK); put(5, 1, DARK); put(3, 3, DARK); put(5, 3, DARK);
        put(4, 1, WHITE); put(3, 2, WHITE); put(5, 2, WHITE); put(4, 3, WHITE);
        put(4, 2, GREEN);
        put(0, 0, WHITE); put(1, 0, ORANGE); put(0, 1, BLUE); put(1, 1, GREEN);
        let fixture = toImage(W, H, pixels);
        result.model = [[1, 50], [2, 50], [3, 50], [3, 255], [8, 3], [1, 120]].map(([size, roughness]) => ({
            size, roughness, worst: worstDiff(pastel(fixture, size, roughness), model(fixture, size, roughness))
        }));
        // The tie block at size 1: 4 DARK vs 4 WHITE, the lower bucket (DARK) wins -> (225,0,0).
        result.tie = at(pastel(fixture, 1, 50), 4, 2);
        // The clipped corner: four singles, the lowest bucket (GREEN, sum 120) wins -> hue 120, v 1 -> (0,255,0)? the
        // value filter gives v = 120/255/3 + .8 = .957 -> g = 244, hue 120 with s = 1.
        result.corner = at(pastel(fixture, 1, 50), 0, 0);
        result.modelCorner = at(model(fixture, 1, 50), 0, 0);

        // 1d. Circle geometry, size 2 on 5 x 5: 21 circle pixels hold 10 DARK and 11 WHITE; the corners are DARK too.
        //     The circle gives WHITE (250 -> 255); a square would give DARK (225).
        let geometry = [];
        for (let y = 0; y < 5; ++y) {
            for (let x = 0; x < 5; ++x) {
                let dark = y < 2 || (y === 2 && x < 2) || (y === 4 && (x === 0 || x === 4));
                geometry.push(dark ? DARK : WHITE);
            }
        }
        result.geometry = at(pastel(toImage(5, 5, geometry), 2, 50), 2, 2);

        // 1e. Out of range values clamp to the plugin's ranges.
        result.clamped = worstDiff(BitmapEffectEngine.pastel(fixture, W, H, {size: 99, roughness: 1000}), pastel(fixture, 8, 255))
            + worstDiff(BitmapEffectEngine.pastel(fixture, W, H, {size: 0, roughness: 0}), pastel(fixture, 1, 3));

        // 1f. The pastel stage does not disturb the Oil Painting+ path that shares the helper (default coarseness).
        result.plusStillWorks = worstDiff(BitmapEffectEngine.oilPaintingPlusPaint(fixture, W, H, 2), pastel(fixture, 2, 50));

        let definition = BitmapEffectEngine.EFFECTS.pastelEffect;
        result.controls = definition.controls.map(c => [c.key, c.label, c.min, c.max, c.defaultValue, c.step].join('|'));
        result.icon = definition.icon;
        return result;
    });
    log('direct: ' + JSON.stringify(direct));
    assert(direct.red.join() === '255,0,0,255', '(200,0,0) -> (255,0,0) (' + direct.red.join() + ')');
    assert(direct.dark.join() === '225,0,0,255', '(64,0,0) -> v = .251 / 3 + .8 -> (225,0,0) (' + direct.dark.join() + ')');
    assert(Math.abs(direct.blue[0] - 38) <= 1 && Math.abs(direct.blue[1] - 74) <= 1 && direct.blue[2] === 255,
        '(30,60,200): hue 229.4 -> 230, s .85 -> about (38,74,255) (' + direct.blue.join() + ')');
    assert(direct.orange[0] === 255 && direct.orange[2] === 0 && (direct.orange[1] === 169 || direct.orange[1] === 170),
        'hue 45 rounds half to even to 40: (255,170,0), not hue 50 (255,212,0) (' + direct.orange.join() + ')');
    assert(direct.grays[0].slice(0, 3).join() === '255,255,255' && direct.grays[1].slice(0, 3).join() === '203,203,203'
        && Math.abs(direct.grays[2][0] - 237) <= 1, 'grays: 250 -> 255, 0 -> 203, 100 -> 237 (' + direct.grays.map(c => c.join()).join(' | ') + ')');
    assert(direct.alpha[3] === 77, 'alpha is kept (' + direct.alpha.join() + ')');
    assert(Math.abs(direct.roughLow[0] - 225) <= 1 && Math.abs(direct.roughHigh[0] - 227) <= 1 && direct.roughLow[0] !== direct.roughHigh[0],
        'Roughness 3 merges the two reds (225), Roughness 255 keeps the majority (227) (' + direct.roughLow.join() + ' / ' + direct.roughHigh.join() + ')');
    direct.model.forEach(run => {
        assert(run.worst <= 1, 'size ' + run.size + ', roughness ' + run.roughness + ' equals the model within one level (worst ' + run.worst + ')');
    });
    assert(direct.tie.join() === '225,0,0,255', 'bucket tie: the lower bucket (DARK) wins (' + direct.tie.join() + ')');
    assert(Math.abs(direct.corner[1] - direct.modelCorner[1]) <= 1 && direct.corner[0] === 0 && direct.corner[2] === 0 && direct.corner[1] > 230,
        'clipped corner: four singles tie, the lowest bucket (GREEN) wins; border pixels are not replicated ('
        + direct.corner.join() + ' vs model ' + direct.modelCorner.join() + ')');
    assert(direct.geometry.join() === '255,255,255,255', 'size 2 uses the circle: the square corners are excluded (' + direct.geometry.join() + ')');
    assert(direct.clamped === 0, 'out of range values clamp to 1..8 and 3..255');
    assert(direct.plusStillWorks === 0, 'Oil Painting+ stage 1 is identical to Pastel at coarseness 50');
    assert(direct.controls.join(' ; ') === 'size|Pastel Size|1|8|3|1 ; roughness|Roughness|3|255|50|1', 'controls: ' + direct.controls.join(' ; '));
    assert(direct.icon === 'bb_pastel_effect.png', 'icon is the prepared bb_pastel_effect.png');

    // ---- Part 2: real UI. ----
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');
    // Fixture: 24 px blocks of the five high-contrast palette colors, pseudo random.
    await app(() => {
        let workspace = window.app.getActiveDocumentWorkspace();
        let layer = workspace.getActiveLayer();
        let surface = layer.getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let image = new ImageData(width, height);
        let palette = [[64, 0, 0], [0, 120, 0], [30, 60, 200], [200, 150, 0], [250, 250, 250]];
        let seed = 777;
        let blocks = new Map();
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let key = Math.floor(y / 24) * 1000 + Math.floor(x / 24);
                if (!blocks.has(key)) {
                    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
                    blocks.set(key, palette[(seed >> 8) % palette.length]);
                }
                let c = blocks.get(key);
                image.data.set([c[0], c[1], c[2], 255], (y * width + x) * 4);
            }
        }
        surface.context.putImageData(image, 0, 0);
        layer.invalidate();
        window.__orig = new Uint8ClampedArray(surface.context.getImageData(0, 0, width, height).data);
    });

    let historyLength = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().getUndoStack().length);
    let undo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepBackward());
    let redo = () => app(() => window.app.getActiveDocumentWorkspace().getHistory().stepForward());
    let setSelection = rect => app(rect => {
        let selection = window.app.getActiveDocumentWorkspace().getSelection();
        selection.reset();
        if (rect !== null) {
            selection.setContinuation(new Rectangle(rect.x, rect.y, rect.width, rect.height), CombineMode.REPLACE);
            selection.commitContinuation();
        }
    }, rect);
    let changedCount = rect => app(rect => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let data = surface.context.getImageData(0, 0, width, height).data;
        let changed = 0;
        let outside = 0;
        for (let y = 0; y < height; ++y) {
            for (let x = 0; x < width; ++x) {
                let offset = (y * width + x) * 4;
                if (data[offset] !== window.__orig[offset] || data[offset + 1] !== window.__orig[offset + 1]
                    || data[offset + 2] !== window.__orig[offset + 2] || data[offset + 3] !== window.__orig[offset + 3]) {
                    changed += 1;
                    if (rect !== null && !(x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height)) {
                        outside += 1;
                    }
                }
            }
        }
        return {changed, outside};
    }, rect);
    // Compares the layer with the engine's result for `values` on the original, optionally only inside rect.
    let diffFromEngine = (values, rect) => app(({values, rect}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let source = new ImageData(new Uint8ClampedArray(window.__orig), width, height);
        let expected = BitmapEffectEngine.pastel(source, width, height, values).data;
        let data = surface.context.getImageData(0, 0, width, height).data;
        let differing = 0;
        let x0 = rect === null ? 0 : rect.x, x1 = rect === null ? width : rect.x + rect.width;
        let y0 = rect === null ? 0 : rect.y, y1 = rect === null ? height : rect.y + rect.height;
        for (let y = y0; y < y1; ++y) {
            for (let x = x0; x < x1; ++x) {
                for (let k = 0; k < 4; ++k) {
                    if (data[(y * width + x) * 4 + k] !== expected[(y * width + x) * 4 + k]) {
                        differing += 1;
                    }
                }
            }
        }
        return differing;
    }, {values, rect});
    // Independent single-pixel model (clipped circle, buckets, HSV filter) on the original, compared with the layer at the
    // given points. Returns {x, y, got, want, worst} per point.
    let comparePoints = (values, points) => app(({values, points}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let orig = window.__orig;
        let bins = Math.round(values.roughness / 255 * 252 + 4);
        let limit = ((2 * values.size + 1) ** 2 + 2) / 4;
        let halfEven = value => {
            let floor = Math.floor(value);
            let fraction = value - floor;
            return fraction < .5 ? floor : fraction > .5 ? floor + 1 : (floor % 2 === 0 ? floor : floor + 1);
        };
        let filter = c => {
            let r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
            let max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
            let s = max === 0 ? 0 : d / max;
            let v = Math.min(1, max / 3 + 0.8);
            if (s === 0) {
                return [1, 2, 3].map(() => Math.trunc(v * 255));
            }
            let h = max === r ? 60 * ((g - b) / d) : max === g ? 60 * (2 + (b - r) / d) : 60 * (4 + (r - g) / d);
            if (h < 0) {
                h += 360;
            }
            h = 10 * halfEven(h / 10) % 360;
            let chroma = v * s;
            let x = chroma * (1 - Math.abs((h / 60) % 2 - 1));
            let m = v - chroma;
            let rgb = [[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]][Math.floor(h / 60)];
            return rgb.map(value => Math.trunc((value + m) * 255));
        };
        return points.map(([x, y]) => {
            let groups = new Map();
            for (let dy = -values.size; dy <= values.size; ++dy) {
                for (let dx = -values.size; dx <= values.size; ++dx) {
                    let sx = x + dx, sy = y + dy;
                    if (dx * dx + dy * dy > limit || sx < 0 || sy < 0 || sx >= width || sy >= height) {
                        continue;
                    }
                    let o = (sy * width + sx) * 4;
                    let b = Math.min(bins - 1, Math.floor((orig[o] + orig[o + 1] + orig[o + 2]) * bins / 768));
                    let group = groups.get(b) || {count: 0, sum: [0, 0, 0]};
                    group.count += 1;
                    for (let k = 0; k < 3; ++k) {
                        group.sum[k] += orig[o + k];
                    }
                    groups.set(b, group);
                }
            }
            let best = null;
            for (let b of Array.from(groups.keys()).sort((p, q) => p - q)) {
                if (best === null || groups.get(b).count > groups.get(best).count) {
                    best = b;
                }
            }
            let group = groups.get(best);
            let want = filter(group.sum.map(total => Math.floor(total / group.count)));
            let got = Array.from(surface.context.getImageData(x, y, 1, 1).data).slice(0, 3);
            return {x, y, got, want, worst: Math.max(...got.map((value, k) => Math.abs(value - want[k])))};
        });
    }, {values, points});
    let pixel = (x, y) => app(({x, y}) => Array.from(window.app.getActiveDocumentWorkspace().getActiveLayer()
        .getSurface().context.getImageData(x, y, 1, 1).data), {x, y});

    let center = async selector => page.evaluate(selector => {
        let rect = document.querySelector(selector).getBoundingClientRect();
        return {x: rect.x + rect.width / 2, y: rect.y + rect.height / 2};
    }, selector);
    let click = async selector => {
        let box = await center(selector);
        await page.mouse.click(box.x, box.y);
    };
    let openArtisticMenu = async () => {
        await click('[id="menu.effects"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.flipHorizontalEffect') !== null,
            null, {timeout: 5000});
        let submenuId = await app(() => {
            let entry = Array.from(document.querySelectorAll('.drop-entry.submenu-entry')).find(element =>
                (element.querySelector('.text') || element).textContent.trim() === 'Artistic');
            return entry === undefined ? null : entry.id;
        });
        assert(submenuId !== null, 'the Effects menu has an Artistic submenu');
        await click('[id="' + submenuId + '"]');
        await page.waitForFunction(() => document.getElementById('menu.effects.pastelEffect') !== null,
            null, {timeout: 5000});
    };
    let closeMenus = async () => {
        await page.keyboard.press('Escape');
        await page.mouse.click(5, 400);
        await page.waitForTimeout(30);
    };
    let readDialog = () => app(() => {
        let dialog = document.querySelector('.effect-config-dialog');
        let content = dialog.querySelector('.effect-config-content');
        return {
            title: dialog.querySelector('.app-dialog-title strong').textContent,
            controlCount: content.children.length,
            numbers: Array.from(content.querySelectorAll('input[type=number]')).map(input => {
                let label = input.closest('.effect-config-row').querySelector('label');
                return {
                    value: input.value, min: input.min, max: input.max, step: input.step,
                    label: label === null ? '' : label.textContent.trim()
                };
            }),
            ranges: content.querySelectorAll('input[type=range]').length,
            others: content.querySelectorAll('select, input[type=checkbox], input[type=color], input[type=text]').length
        };
    });
    let openDialog = async () => {
        await openArtisticMenu();
        await click('[id="menu.effects.pastelEffect"]');
        await page.waitForSelector('.effect-config-dialog', {timeout: 5000});
        await page.waitForTimeout(50);
        return readDialog();
    };
    let confirmDialog = async () => {
        let before = await historyLength();
        await click('.effect-config-dialog button[type=submit]');
        await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 60000});
        await page.waitForFunction(count => window.app.getActiveDocumentWorkspace().getHistory()
            .getUndoStack().length > count, before, {timeout: 60000});
        return (await historyLength()) - before;
    };
    let setField = (index, value) => page.fill('.effect-config-content input[type=number] >> nth=' + index, String(value));
    let settle = async () => {
        await page.waitForFunction(() => !document.documentElement.classList.contains('effect-rendering'),
            null, {timeout: 60000});
        await page.waitForTimeout(400);
    };
    let runEffect = async (values, name) => {
        await app(() => BitmapEffectAction.forgetDefinition(BitmapEffectEngine.EFFECTS.pastelEffect));
        let opened = await openDialog();
        if (values !== null) {
            await setField(0, values.size);
            await setField(1, values.roughness);
        }
        await settle();
        let state = await readDialog();
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
        return {opened, state};
    };
    let defaults = {size: 3, roughness: 50};
    // Interior (block centers), block edges and the image corners. Blocks are 24 px.
    let samplePoints = [[12, 12], [60, 36], [23, 12], [24, 12], [12, 23], [12, 24], [24, 24], [0, 0], [size.width - 1, size.height - 1]];

    // 1. Menu.
    await openArtisticMenu();
    let texts = await app(() => {
        let entry = document.getElementById('menu.effects.pastelEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Artistic submenu: ' + texts.join(' | '));
    assert(texts.includes('Pastel') && texts.includes('Oil Painting') && texts.includes('Oil Painting+') && texts.includes('Dream')
        && texts.includes('Pencil Sketch') && texts.includes('Ink Sketch'), 'Artistic lists Pastel next to the other artistic effects');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.pastelEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_pastel_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('artistic-submenu');
    await closeMenus();

    // 2. Dialog defaults and ranges.
    await app(() => BitmapEffectAction.forgetDefinition(BitmapEffectEngine.EFFECTS.pastelEffect));
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Pastel', 'the dialog title is the effect name (' + dialog.title + ')');
    assert(dialog.controlCount === 2 && dialog.numbers.length === 2 && dialog.ranges === 2 && dialog.others === 0,
        'the dialog has exactly two sliders with number fields');
    let expectedControls = [['Pastel Size', '3', '1', '8'], ['Roughness', '50', '3', '255']];
    dialog.numbers.forEach((control, index) => {
        let e = expectedControls[index];
        assert(control.label === e[0] && control.value === e[1] && control.min === e[2] && control.max === e[3] && control.step === '1',
            'control ' + (index + 1) + ' is ' + e[0] + ' ' + e[2] + '..' + e[3] + ' default ' + e[1] + ' (' + JSON.stringify(control) + ')');
    });
    await shot('dialog-defaults');

    // Cancel after changing a value: the preview changes pixels, Cancel restores them and adds no history entry.
    await setField(0, 2);
    await settle();
    let previewing = await changedCount(null);
    assert(previewing.changed > 0, 'the preview changes pixels while the dialog is open (' + previewing.changed + ')');
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let restored = await changedCount(null);
    assert(restored.changed === 0, 'Cancel restores the original pixels (changed: ' + restored.changed + ')');

    // 3. Defaults through the dialog: one commit, equal to the independent model at the sample points and to the engine, undoable.
    let started1 = Date.now();
    let run = await runEffect(null, 'defaults');
    log('default run took ' + ((Date.now() - started1) / 1000).toFixed(1) + 's');
    assert(run.state.numbers.map(n => n.value).join() === '3,50', 'the default run used 3, 50');
    let points = await comparePoints(defaults, samplePoints);
    log('default sample points: ' + JSON.stringify(points));
    points.forEach(p => {
        assert(p.worst <= 1, 'defaults at (' + p.x + ',' + p.y + '): got ' + p.got.join() + ', model ' + p.want.join());
    });
    assert((await diffFromEngine(defaults, null)) === 0, 'the committed pixels equal the engine result for the defaults');
    let changed = await changedCount(null);
    assert(changed.changed > 1000, 'the effect changed the image (' + changed.changed + ' pixels)');
    await undo();
    assert((await changedCount(null)).changed === 0, 'undo restores the original pixels');
    await redo();
    assert((await diffFromEngine(defaults, null)) === 0, 'redo reapplies the defaults result');
    await undo();
    assert((await changedCount(null)).changed === 0, 'second undo restores the original pixels');

    // 4. Non-default values typed into the fields.
    let other = {size: 5, roughness: 200};
    run = await runEffect(other, 'typed');
    assert(run.state.numbers.map(n => n.value).join() === '5,200', 'typed values were accepted (' + run.state.numbers.map(n => n.value).join() + ')');
    let typedPoints = await comparePoints(other, samplePoints);
    log('typed sample points: ' + JSON.stringify(typedPoints));
    typedPoints.forEach(p => {
        assert(p.worst <= 1, 'size 5 / roughness 200 at (' + p.x + ',' + p.y + '): got ' + p.got.join() + ', model ' + p.want.join());
    });
    assert((await diffFromEngine(other, null)) === 0, 'typed run equals the engine result for 5, 200');
    assert((await diffFromEngine(defaults, null)) > 0, 'the typed run differs from the default run');
    await undo();
    assert((await changedCount(null)).changed === 0, 'undo after the typed run restores the original pixels');

    // 5. Selection boundary: only the selection changes; its edge pixels still read their outside neighbors, so the inside
    //    equals the whole-image result at the same positions (the plugin renders only the selected rectangle from the full source).
    let rect = {x: 100, y: 96, width: 60, height: 48};
    await setSelection(rect);
    await runEffect(null, 'selection');
    let selectionState = await changedCount(rect);
    log('selection run: ' + JSON.stringify(selectionState));
    assert(selectionState.changed > 100, 'the selection run changed pixels (' + selectionState.changed + ')');
    assert(selectionState.outside === 0, 'nothing outside the selection changed (' + selectionState.outside + ' pixels)');
    assert((await diffFromEngine(defaults, rect)) === 0,
        'inside the selection the result equals the whole-image result, including the edge rows and columns');
    let edgePoints = [[rect.x, rect.y], [rect.x + rect.width - 1, rect.y + rect.height - 1], [rect.x + 30, rect.y]];
    (await comparePoints(defaults, edgePoints)).forEach(p => {
        assert(p.worst <= 1, 'selection edge pixel (' + p.x + ',' + p.y + '): got ' + p.got.join() + ', model ' + p.want.join());
    });
    let edges = [await pixel(rect.x - 1, rect.y + 5), await pixel(rect.x + rect.width, rect.y + 5),
        await pixel(rect.x + 5, rect.y - 1), await pixel(rect.x + 5, rect.y + rect.height)];
    let originals = await app(rect => [[rect.x - 1, rect.y + 5], [rect.x + rect.width, rect.y + 5],
        [rect.x + 5, rect.y - 1], [rect.x + 5, rect.y + rect.height]].map(([x, y]) => {
        let width = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface().getWidth();
        return Array.from(window.__orig.slice((y * width + x) * 4, (y * width + x) * 4 + 4));
    }), rect);
    assert(edges.every((c, i) => c.join() === originals[i].join()), 'pixels just outside the selection keep their source values');
    await shot('selection-result');
    await undo();
    assert((await changedCount(null)).changed === 0, 'undo after the selection run restores the original pixels');
    await setSelection(null);
    log('history length ' + (await historyLength()));
};
