// bb-oil-painting-plus-001: Effects > Artistic > Oil Painting+ (after BoltBait's Oil Painting+ plugin).
// Level: real mouse clicks on Effects, the Artistic submenu, the entry and OK / Cancel; control values are typed into
// the dialog's number fields (page.fill). Pixels, history and selections go through the app API (page.evaluate).
// Part 1 calls the engine stages directly on tiny fixtures and compares them with a model written in this file.
//
// The plugin (decompiled OilPaintingPlusEffectPlugin) renders, for Shadow Amount A1, Brush Size A2, Shadow Detail A3:
//   pas = Oil Painting(brush A2, coarseness 50) of the source, then per pixel hue snapped to 10 degrees (ties to even),
//         v -> min(1, v / 3 + 0.8)
//   med = Median(A2, 50) of the source;  top = Pencil Sketch(tip A3, color range 2 * A3) of med
//   dst = Median(2 * A2, 50) of pas, then Multiply(dst, top) A1 times.
// The model here derives, without reading production results:
//   - the Oil Painting neighborhood (circle, dx^2 + dy^2 <= ((2r + 1)^2 + 2) / 4), clipped at the image border,
//   - the intensity bucket (mean of R, G, B into 53 buckets), the most frequent bucket with the lowest one winning ties,
//   - the clipped median, and the rounded byte Multiply.
// The Pencil Sketch layer `top` is taken from the app's own Pencil Sketch effect (a Gaussian blur that cannot be modeled
// exactly here), so the final comparison is exact for everything except that layer's own values.
module.exports = async ({page, app, shot, assert, log: plainLog}) => {
    let started = Date.now();
    let log = line => plainLog(((Date.now() - started) / 1000).toFixed(1) + 's ' + line);

    // ---- Part 1: engine stages against the model, on tiny fixtures (direct calls). ----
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

        // Palette with well separated buckets: bucket = floor(sum * 53 / 768).
        let DARK = [64, 0, 0];      // 4
        let GREEN = [0, 120, 0];    // 8
        let BLUE = [30, 60, 200];   // 20
        let ORANGE = [200, 150, 0]; // 24
        let WHITE = [250, 250, 250]; // 51
        let palette = [DARK, GREEN, BLUE, ORANGE, WHITE];
        let bucket = c => Math.min(52, Math.floor((c[0] + c[1] + c[2]) * 53 / 768));
        result.buckets = palette.map(bucket);

        // Fixture 1, 8 x 6. Pseudo random palette filler, plus:
        //  - tie block, center (4, 2): 4 DARK corners, 4 WHITE edges, 1 GREEN center. 4 vs 4, bucket 4 < 51.
        //  - clipped corner (0, 0): WHITE, ORANGE, BLUE, GREEN each once in its 2 x 2 clipped neighborhood.
        let W = 8, H = 6;
        let seed = 12345;
        let next = () => {
            seed = (seed * 1103515245 + 12345) & 0x7fffffff;
            return (seed >> 8) % palette.length;
        };
        let pixels = [];
        for (let i = 0; i < W * H; ++i) {
            pixels.push(palette[next()]);
        }
        let put = (x, y, c) => {
            pixels[y * W + x] = c;
        };
        put(3, 1, DARK); put(5, 1, DARK); put(3, 3, DARK); put(5, 3, DARK);
        put(4, 1, WHITE); put(3, 2, WHITE); put(5, 2, WHITE); put(4, 3, WHITE);
        put(4, 2, GREEN);
        put(0, 0, WHITE); put(1, 0, ORANGE); put(0, 1, BLUE); put(1, 1, GREEN);
        let fixture = toImage(W, H, pixels);

        // Model: Oil Painting with a clipped circle, buckets and lowest-bucket tie break.
        let modelOil = (image, radius) => {
            let out = new ImageData(image.width, image.height);
            let limit = ((2 * radius + 1) ** 2 + 2) / 4;
            for (let y = 0; y < image.height; ++y) {
                for (let x = 0; x < image.width; ++x) {
                    let groups = new Map();
                    for (let dy = -radius; dy <= radius; ++dy) {
                        for (let dx = -radius; dx <= radius; ++dx) {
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
                    for (let k = 0; k < 4; ++k) {
                        out.data[(y * image.width + x) * 4 + k] = Math.floor(group.sum[k] / group.count);
                    }
                }
            }
            return out;
        };
        let modelMedian = (image, radius) => {
            let out = new ImageData(image.width, image.height);
            for (let y = 0; y < image.height; ++y) {
                for (let x = 0; x < image.width; ++x) {
                    for (let k = 0; k < 4; ++k) {
                        let values = [];
                        for (let sy = Math.max(0, y - radius); sy <= Math.min(image.height - 1, y + radius); ++sy) {
                            for (let sx = Math.max(0, x - radius); sx <= Math.min(image.width - 1, x + radius); ++sx) {
                                values.push(image.data[(sy * image.width + sx) * 4 + k]);
                            }
                        }
                        values.sort((p, q) => p - q);
                        out.data[(y * image.width + x) * 4 + k] = values[Math.floor((values.length - 1) / 2)];
                    }
                }
            }
            return out;
        };
        // Standard HSV posterize of the plugin: hue to 10 degrees (half to even), v -> min(1, v / 3 + .8).
        let halfEven = value => {
            let floor = Math.floor(value);
            let fraction = value - floor;
            return fraction < .5 ? floor : fraction > .5 ? floor + 1 : (floor % 2 === 0 ? floor : floor + 1);
        };
        let modelPosterize = c => {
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
            let sector = Math.floor(h / 60);
            let rgb = [[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]][sector];
            return rgb.map(value => Math.trunc((value + m) * 255));
        };
        let worstDiff = (a, b) => {
            let worst = 0;
            for (let i = 0; i < a.data.length; ++i) {
                worst = Math.max(worst, Math.abs(a.data[i] - b.data[i]));
            }
            return worst;
        };

        // 1a. Oil stage, radius 1 and radius 2, exact.
        for (let radius of [1, 2]) {
            let got = BitmapEffectEngine.oilPlusOil(fixture, W, H, radius);
            let want = modelOil(fixture, radius);
            result['oil' + radius] = worstDiff(got, want);
        }
        let oil1 = BitmapEffectEngine.oilPlusOil(fixture, W, H, 1);
        result.tieCenter = at(oil1, 4, 2);          // expected the DARK average (64, 0, 0)
        result.clippedCorner = at(oil1, 0, 0);       // expected GREEN, the lowest bucket of four singles
        result.modelClippedCorner = at(modelOil(fixture, 1), 0, 0);

        // 1b. Geometry sample, radius 2 on a 5 x 5 image: the 21 circle pixels hold 10 DARK and 11 WHITE; the four
        //     corners (outside the circle) are DARK too. Circle => WHITE wins; a full square would give DARK.
        let geometry = [];
        for (let y = 0; y < 5; ++y) {
            for (let x = 0; x < 5; ++x) {
                let dark = y < 2 || (y === 2 && x < 2) || (y === 4 && (x === 0 || x === 4));
                geometry.push(dark ? DARK : WHITE);
            }
        }
        let geometryImage = toImage(5, 5, geometry);
        let geoOil = BitmapEffectEngine.oilPlusOil(geometryImage, 5, 5, 2);
        result.geometryCenter = at(geoOil, 2, 2);
        result.geometryModel = at(modelOil(geometryImage, 2), 2, 2);

        // 1c. Posterize: the stage 1 result against the standard HSV model (within one level for the byte truncation).
        for (let radius of [1, 2]) {
            let pas = BitmapEffectEngine.oilPaintingPlusPaint(fixture, W, H, radius);
            let oil = modelOil(fixture, radius);
            let want = new ImageData(W, H);
            for (let i = 0; i < W * H; ++i) {
                let c = modelPosterize(Array.from(oil.data.slice(i * 4, i * 4 + 3)));
                want.data.set([c[0], c[1], c[2], oil.data[i * 4 + 3]], i * 4);
            }
            result['pas' + radius] = worstDiff(pas, want);
        }
        // Hue tie: (200, 150, 0) has hue 45; half to even gives 40, so G / R is about 2 / 3 and not 5 / 6.
        let orangeImage = toImage(3, 3, new Array(9).fill(ORANGE));
        result.orangePas = at(BitmapEffectEngine.oilPaintingPlusPaint(orangeImage, 3, 3, 1), 1, 1);
        // Gray and black go through the same value filter: gray 250 -> 255; black -> 204 (0.8 * 255).
        let grayImage = toImage(3, 1, [[250, 250, 250], [0, 0, 0], [100, 100, 100]]);
        result.grays = [
            at(BitmapEffectEngine.oilPaintingPlusPaint(toImage(3, 3, new Array(9).fill([250, 250, 250])), 3, 3, 1), 1, 1),
            at(BitmapEffectEngine.oilPaintingPlusPaint(toImage(3, 3, new Array(9).fill([0, 0, 0])), 3, 3, 1), 1, 1),
            at(BitmapEffectEngine.oilPaintingPlusPaint(toImage(3, 3, new Array(9).fill([100, 100, 100])), 3, 3, 1), 1, 1)
        ];
        void grayImage;

        // 1d. Median stage, clipped border, two radii.
        for (let radius of [1, 3]) {
            result['median' + radius] = worstDiff(BitmapEffectEngine.oilPlusMedian(fixture, W, H, radius),
                modelMedian(fixture, radius));
        }

        // 1e. Whole pipeline at different settings (second radius, several Shadow Amounts):
        //     model = Multiply^A1(Median(2 * A2) of the production-free pas model... fed with the production pas, top from
        //     the app's own Pencil Sketch).
        let settings = [
            {shadowAmount: 1, brushSize: 1, shadowDetail: 1},
            {shadowAmount: 3, brushSize: 2, shadowDetail: 2},
            {shadowAmount: 5, brushSize: 3, shadowDetail: 3}
        ];
        result.pipeline = settings.map(values => {
            let got = BitmapEffectEngine.oilPaintingPlus(fixture, W, H, values, null);
            let pas = BitmapEffectEngine.oilPaintingPlusPaint(fixture, W, H, values.brushSize);
            let dst = modelMedian(pas, values.brushSize * 2);
            // top: Median(A2) of the source, then the app's Pencil Sketch with tip A3 and range 2 * A3.
            let top = BitmapEffectEngine.pencilSketch(modelMedian(fixture, values.brushSize), W, H,
                {tip: values.shadowDetail, range: values.shadowDetail * 2});
            let want = new ImageData(new Uint8ClampedArray(dst.data), W, H);
            for (let i = 0; i < W * H; ++i) {
                for (let k = 0; k < 3; ++k) {
                    let value = want.data[i * 4 + k];
                    for (let pass = 0; pass < values.shadowAmount; ++pass) {
                        value = Math.round(value * top.data[i * 4 + k] / 255);
                    }
                    want.data[i * 4 + k] = value;
                }
            }
            return {values, worst: worstDiff(got, want), sample: at(got, 4, 2)};
        });
        // Menu of control definitions.
        let definition = BitmapEffectEngine.EFFECTS.oilPaintingPlusEffect;
        result.controls = definition.controls.map(c => [c.key, c.label, c.min, c.max, c.defaultValue, c.step].join('|'));
        return result;
    });
    log('direct: ' + JSON.stringify(direct));
    assert(direct.buckets.join() === '4,8,20,24,51', 'fixture buckets are 4, 8, 20, 24, 51 (' + direct.buckets.join() + ')');
    assert(direct.oil1 === 0, 'Oil stage radius 1 equals the model on every channel (worst diff ' + direct.oil1 + ')');
    assert(direct.oil2 === 0, 'Oil stage radius 2 equals the model on every channel (worst diff ' + direct.oil2 + ')');
    assert(direct.tieCenter.join() === '64,0,0,255',
        'bucket tie (4 DARK vs 4 WHITE): the lower bucket wins and its average is (64,0,0) (' + direct.tieCenter.join() + ')');
    assert(direct.clippedCorner.join() === '0,120,0,255' && direct.modelClippedCorner.join() === '0,120,0,255',
        'clipped corner: four singles tie, the lowest bucket (GREEN) wins; border pixels are not replicated ('
        + direct.clippedCorner.join() + ')');
    assert(direct.geometryCenter.join() === '250,250,250,255' && direct.geometryModel.join() === '250,250,250,255',
        'radius 2 uses the circle: the four square corners are excluded (' + direct.geometryCenter.join() + ')');
    assert(direct.pas1 <= 1 && direct.pas2 <= 1, 'Posterize stage within one level of the HSV model (worst '
        + direct.pas1 + ' / ' + direct.pas2 + ')');
    let orange = direct.orangePas;
    assert(orange[0] === 255 && orange[2] === 0 && (orange[1] === 169 || orange[1] === 170),
        'hue 45 rounds half to even to 40 degrees: G is about 170, not 212 (' + orange.join() + ')');
    assert(direct.grays[0].slice(0, 3).join() === '255,255,255' && direct.grays[1].slice(0, 3).join() === '203,203,203'
        && Math.abs(direct.grays[2][0] - 237) <= 1, 'grays go through the value filter: 250 -> 255, 0 -> 203 '
        + '(1 - 0.3 + 0.1 is 0.7999999999999999 in doubles, so 203.99 truncates), 100 -> 237 ('
        + direct.grays.map(c => c.join()).join(' | ') + ')');
    assert(direct.median1 === 0 && direct.median3 === 0, 'Median stage with clipped border equals the model for radius 1 and 3');
    for (let run of direct.pipeline) {
        log('pipeline ' + JSON.stringify(run.values) + ' worst ' + run.worst + ' sample ' + run.sample.join());
        assert(run.worst === 0, 'whole pipeline equals Multiply^' + run.values.shadowAmount + '(Median(2 * ' + run.values.brushSize
            + ') of Posterize) with the Pencil Sketch layer (worst diff ' + run.worst + ')');
    }
    assert(direct.controls.join(' ; ') === 'shadowAmount|Shadow Amount|1|10|5|1 ; brushSize|Brush Size|1|10|5|1 ; '
        + 'shadowDetail|Shadow Detail|1|10|3|1', 'controls: ' + direct.controls.join(' ; '));

    // ---- Part 2: real UI. ----
    let size = await app(() => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        return {width: surface.getWidth(), height: surface.getHeight()};
    });
    log('document ' + size.width + 'x' + size.height);
    assert(size.width >= 400 && size.height >= 300, 'blank document is large enough for the probe');
    // Fixture: 24 px blocks of the five palette colors, pseudo random.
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
    // Compares the layer with the engine's own result for `values` on the original (whole image), optionally only
    // inside rect; returns the count of differing channel values.
    let diffFromEngine = (values, rect) => app(({values, rect}) => {
        let surface = window.app.getActiveDocumentWorkspace().getActiveLayer().getSurface();
        let width = surface.getWidth();
        let height = surface.getHeight();
        let source = new ImageData(new Uint8ClampedArray(window.__orig), width, height);
        let expected = BitmapEffectEngine.oilPaintingPlus(source, width, height, values, null).data;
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
        await page.waitForFunction(() => document.getElementById('menu.effects.oilPaintingPlusEffect') !== null,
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
        await click('[id="menu.effects.oilPaintingPlusEffect"]');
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
    // Runs the effect through the dialog; values === null keeps the dialog defaults.
    let runEffect = async (values, name) => {
        await app(() => BitmapEffectAction.forgetDefinition(BitmapEffectEngine.EFFECTS.oilPaintingPlusEffect));
        let opened = await openDialog();
        if (values !== null) {
            await setField(0, values.shadowAmount);
            await setField(1, values.brushSize);
            await setField(2, values.shadowDetail);
        }
        await settle();
        let state = await readDialog();
        await shot('dialog-' + name);
        let added = await confirmDialog();
        assert(added === 1, name + ' adds exactly one history entry (got ' + added + ')');
        await shot(name);
        return {opened, state};
    };
    let defaults = {shadowAmount: 5, brushSize: 5, shadowDetail: 3};

    // 1. Menu.
    await openArtisticMenu();
    let texts = await app(() => {
        let entry = document.getElementById('menu.effects.oilPaintingPlusEffect');
        return Array.from(entry.parentElement.children).map(child => (child.querySelector('.text') || child).textContent.trim());
    });
    log('Artistic submenu: ' + texts.join(' | '));
    assert(texts.includes('Oil Painting+') && texts.includes('Oil Painting') && texts.includes('Dream')
        && texts.includes('Pencil Sketch') && texts.includes('Ink Sketch'), 'Artistic lists Oil Painting+ next to Oil Painting and the others');
    let icon = await app(() => {
        let image = document.getElementById('menu.effects.oilPaintingPlusEffect').querySelector('img.icon');
        return {src: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0};
    });
    assert(icon.src.endsWith('bb_oil_painting_plus_effect.png') && icon.loaded, 'the menu icon loads (' + icon.src + ')');
    await shot('artistic-submenu');
    await closeMenus();

    // 2. Dialog defaults and ranges.
    await app(() => BitmapEffectAction.forgetDefinition(BitmapEffectEngine.EFFECTS.oilPaintingPlusEffect));
    let dialog = await openDialog();
    log('dialog: ' + JSON.stringify(dialog));
    assert(dialog.title === 'Oil Painting+', 'the dialog title is the effect name (' + dialog.title + ')');
    assert(dialog.controlCount === 3 && dialog.numbers.length === 3 && dialog.ranges === 3 && dialog.others === 0,
        'the dialog has exactly three sliders with number fields');
    let expectedControls = [['Shadow Amount', '5'], ['Brush Size', '5'], ['Shadow Detail', '3']];
    dialog.numbers.forEach((control, index) => {
        assert(control.label === expectedControls[index][0] && control.value === expectedControls[index][1]
            && control.min === '1' && control.max === '10' && control.step === '1',
            'control ' + (index + 1) + ' is ' + expectedControls[index][0] + ' 1..10 default ' + expectedControls[index][1]
            + ' (' + JSON.stringify(control) + ')');
    });
    await shot('dialog-defaults');

    // Cancel after changing a value: the preview changes pixels, Cancel restores them and adds no history entry.
    await setField(1, 2);
    await settle();
    let previewing = await changedCount(null);
    assert(previewing.changed > 0, 'the preview changes pixels while the dialog is open (' + previewing.changed + ')');
    let before = await historyLength();
    await click('.effect-config-footer button[type=button]');
    await page.waitForSelector('.effect-config-dialog', {state: 'detached', timeout: 5000});
    assert((await historyLength()) === before, 'Cancel adds no history entry');
    let restored = await changedCount(null);
    assert(restored.changed === 0, 'Cancel restores the original pixels (changed: ' + restored.changed + ')');

    // 3. Defaults through the dialog: one commit, equal to the engine's result, undoable.
    let started1 = Date.now();
    let run = await runEffect(null, 'defaults');
    log('default run took ' + ((Date.now() - started1) / 1000).toFixed(1) + 's');
    assert(run.state.numbers.map(n => n.value).join() === '5,5,3', 'the default run used 5, 5, 3');
    let mismatch = await diffFromEngine(defaults, null);
    assert(mismatch === 0, 'the committed pixels equal the engine result for the defaults (' + mismatch + ' differing values)');
    let changed = await changedCount(null);
    assert(changed.changed > 1000, 'the effect changed the image (' + changed.changed + ' pixels)');
    let probePixel = await pixel(100, 100);
    log('pixel (100,100) after defaults: ' + probePixel.join());
    await undo();
    assert((await changedCount(null)).changed === 0, 'undo restores the original pixels');
    await redo();
    assert((await diffFromEngine(defaults, null)) === 0, 'redo reapplies the defaults result');
    await undo();
    assert((await changedCount(null)).changed === 0, 'second undo restores the original pixels');

    // 4. Non-default values typed into the fields (second brush size, different shadow settings).
    let other = {shadowAmount: 2, brushSize: 2, shadowDetail: 6};
    run = await runEffect(other, 'typed');
    assert(run.state.numbers.map(n => n.value).join() === '2,2,6', 'typed values were accepted (' + run.state.numbers.map(n => n.value).join() + ')');
    assert((await diffFromEngine(other, null)) === 0, 'typed run equals the engine result for 2, 2, 6');
    let defaultsDiffer = await diffFromEngine(defaults, null);
    assert(defaultsDiffer > 0, 'the typed run differs from the default run (' + defaultsDiffer + ' values)');
    await undo();
    assert((await changedCount(null)).changed === 0, 'undo after the typed run restores the original pixels');

    // 5. Selection boundary: only the selection bounds change; its edge pixels still read their outside neighbors,
    //    so the inside equals the whole-image result at the same positions.
    let rect = {x: 100, y: 96, width: 60, height: 48};
    await setSelection(rect);
    await runEffect(null, 'selection');
    let selectionState = await changedCount(rect);
    log('selection run: ' + JSON.stringify(selectionState));
    assert(selectionState.changed > 100, 'the selection run changed pixels (' + selectionState.changed + ')');
    assert(selectionState.outside === 0, 'nothing outside the selection changed (' + selectionState.outside + ' pixels)');
    assert((await diffFromEngine(defaults, rect)) === 0,
        'inside the selection the result equals the whole-image result, including the edge rows and columns');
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
