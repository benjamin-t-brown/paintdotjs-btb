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

class ChartRenderer {

    static FONT_FAMILY = "'Microsoft Sans Serif', Arial, Helvetica, sans-serif";
    static LABEL_EM = 11;
    static TITLE_EM = 40 / 3;
    static LINE_WIDTH = 3;
    static GRID_COLOR = "#d3d3d3";
    static DEPTH = 10;

    // The Y axis scale: it starts at 0 when every value is positive (and ends
    // at 0 when every value is negative), steps are 1, 2, 2.5, 5 or 10 times a
    // power of ten, about one step per 25 pixels of plot height (2..10 steps),
    // and the ends are rounded out to whole steps.
    static scale(model, plotHeight) {
        let min = Infinity;
        let max = -Infinity;
        for (const series of model.series) {
            for (const value of series.values) {
                if (value !== null) {
                    min = Math.min(min, value);
                    max = Math.max(max, value);
                }
            }
        }
        if (min === Infinity) {
            min = 0;
            max = 1;
        }
        if (min > 0) {
            min = 0;
        }
        if (max < 0) {
            max = 0;
        }
        if (min === max) {
            max = min + 1;
        }
        const target = Math.max(2, Math.min(10, Math.floor(plotHeight / 25)));
        const raw = (max - min) / target;
        const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
        const normalized = raw / magnitude;
        let step = 10;
        for (const candidate of [1, 2, 2.5, 5]) {
            if (normalized <= candidate + 1e-9) {
                step = candidate;
                break;
            }
        }
        step *= magnitude;
        const axisMin = Math.floor(min / step + 1e-9) * step;
        const axisMax = Math.ceil(max / step - 1e-9) * step;
        const count = Math.round((axisMax - axisMin) / step);
        return {min: axisMin, max: axisMax, step, count};
    }

    static labelFont() {
        return this.LABEL_EM + "px " + this.FONT_FAMILY;
    }

    // How a type is drawn on the Cartesian plot: lines, markers, bars or areas.
    static kind(type) {
        if (type === "point" || type === "fastPoint" || type === "bubble") {
            return "point";
        }
        if (type === "column" || type === "bar") {
            return "bar";
        }
        if (type === "area" || type === "splineArea" || type === "range" || type === "splineRange") {
            return "area";
        }
        return "line";
    }

    // The path through the points: straight, a Catmull-Rom spline (the
    // chart's default line tension) or a step line.
    static mode(type) {
        if (type === "spline" || type === "splineArea" || type === "splineRange") {
            return "spline";
        }
        return type === "stepLine" ? "step" : "line";
    }

    static shade(color, factor) {
        const value = parseInt(color.slice(1), 16);
        const part = shift => Math.max(0, Math.min(255, Math.round(((value >> shift) & 255) * factor)));
        return "rgb(" + part(16) + "," + part(8) + "," + part(0) + ")";
    }

    static rgba(color, alpha) {
        const value = parseInt(color.slice(1), 16);
        return "rgba(" + ((value >> 16) & 255) + "," + ((value >> 8) & 255) + "," + (value & 255) + "," + alpha + ")";
    }

    // The key's entries: the series, or the points of a pie like chart.
    static legendEntries(model) {
        if (ChartModel.isPieLike(model.type)) {
            return model.columns.map((name, index) => ({name, color: model.pointColors[index]}));
        }
        return model.series.map(series => ({name: series.name, color: series.color}));
    }

    // The plot rectangle (the axes' inner area) of a chart of the given size:
    // 3% outer margins, the title band above, the legend column on the right,
    // the axis titles and the tick labels around. measure(text) gives a text
    // width in label font pixels. Pixel columns/rows left and bottom hold the
    // axis lines; the plot spans left..right and top..bottom. A Bar chart
    // swaps the axes (the X axis, its title and the column names are on the
    // left); the pie like types have no axes (the plot is the free area) and
    // Radar and Polar use the area for their circle. The axis titles are not
    // used by the pie like types.
    static layout(model, width, height, measure) {
        const type = model.type;
        const pieLike = ChartModel.isPieLike(type);
        const radial = type === "radar" || type === "polar";
        const horizontal = type === "bar";
        const lineHeight = Math.ceil(this.LABEL_EM * 1.2);
        const marginX = Math.round(width * 0.03);
        const marginY = Math.round(height * 0.03);
        const titleBand = model.title === "" ? 0 : Math.ceil(this.TITLE_EM * 1.2) + 4;
        const entries = this.legendEntries(model);
        const legendWidth = model.key
            ? Math.ceil(Math.max(...entries.map(entry => measure(entry.name)))) + 14 + 4 + 8 + 8
            : 0;
        const right0 = width - marginX - legendWidth;
        const common = {type, pieLike, radial, horizontal, lineHeight, marginX, marginY, titleBand, legendWidth};
        if (pieLike) {
            return {...common, left: marginX, right: right0, top: marginY + titleBand + 4, bottom: height - marginY,
                bottomTitle: "", leftTitle: "", scale: null, labels: []};
        }
        const bottomTitle = horizontal ? model.yTitle : model.xTitle;
        const leftTitle = horizontal ? model.xTitle : model.yTitle;
        const depth = model.threeD && !radial ? this.DEPTH : 0;
        const top = marginY + titleBand + Math.ceil(lineHeight / 2) + depth;
        const titleBottom = bottomTitle === "" ? 0 : lineHeight + 4;
        const titleLeft = leftTitle === "" ? 0 : lineHeight + 4;
        if (radial) {
            return {...common, left: marginX + titleLeft, right: right0, top, bottom: height - marginY - titleBottom,
                bottomTitle, leftTitle, scale: null, labels: []};
        }
        if (horizontal) {
            const bottom = height - marginY - titleBottom - lineHeight - 6;
            const left = marginX + titleLeft + Math.ceil(Math.max(...model.columns.map(label => measure(label)))) + 6;
            const right = right0 - 12 - depth;
            const scale = this.scale(model, (right - left) * 0.42);
            const labels = [];
            for (let index = 0; index <= scale.count; ++index) {
                labels.push(ChartModel.formatNumber(scale.min + index * scale.step));
            }
            return {...common, left, right, top, bottom, bottomTitle, leftTitle, scale, labels};
        }
        const bottom = height - marginY - titleBottom - lineHeight - 6;
        const scale = this.scale(model, bottom - top);
        const labels = [];
        for (let index = 0; index <= scale.count; ++index) {
            labels.push(ChartModel.formatNumber(scale.min + index * scale.step));
        }
        const labelWidth = Math.ceil(Math.max(...labels.map(label => measure(label))));
        const left = marginX + titleLeft + labelWidth + 6;
        const right = right0 - depth;
        return {...common, left, right, top, bottom, bottomTitle, leftTitle, scale, labels};
    }

    // Draws the chart on a new canvas of exactly width x height: opaque white
    // background, black axes, light grey grid lines, the series in the
    // chosen type, the labels around the plot and the key.
    static render(input, width, height) {
        const model = ChartModel.normalize(input);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const context = canvas.getContext("2d");
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.font = this.labelFont();
        const measure = text => context.measureText(text).width;
        const plot = this.layout(model, width, height, measure);
        const {left, right, top, bottom, lineHeight} = plot;

        // Title
        if (model.title !== "") {
            context.font = "bold " + this.TITLE_EM + "px " + this.FONT_FAMILY;
            context.fillStyle = "#000000";
            context.textAlign = "center";
            context.textBaseline = "top";
            context.fillText(model.title, width / 2, plot.marginY + 2);
        }
        context.font = this.labelFont();
        context.textBaseline = "middle";
        if (right - left >= 2 && bottom - top >= 2) {
            if (plot.pieLike) {
                ChartRadialRenderer.renderPieLike(context, model, plot);
            } else if (plot.radial) {
                ChartRadialRenderer.renderRadial(context, model, plot, measure);
            } else {
                this.renderCartesian(context, model, plot, measure);
            }

            // Axis titles
            context.font = this.labelFont();
            context.fillStyle = "#000000";
            context.textAlign = "center";
            context.textBaseline = "middle";
            if (plot.bottomTitle !== "") {
                context.fillText(plot.bottomTitle, (left + right) / 2, height - plot.marginY - lineHeight / 2);
            }
            if (plot.leftTitle !== "") {
                context.save();
                context.translate(plot.marginX + lineHeight / 2, (top + bottom) / 2);
                context.rotate(-Math.PI / 2);
                context.fillText(plot.leftTitle, 0, 0);
                context.restore();
            }
        }

        // Key
        if (model.key) {
            this.renderKey(context, model, plot);
        }
        return canvas;
    }

    // The key on the right: a line sample for the line types, a box for the
    // others; the pie like types list their points.
    static renderKey(context, model, plot) {
        const rowHeight = plot.lineHeight + 4;
        const entries = this.legendEntries(model);
        const lines = !plot.pieLike && this.kind(model.type) === "line";
        const right = plot.right;
        let y = (plot.top + plot.bottom) / 2 - entries.length * rowHeight / 2;
        context.font = this.labelFont();
        context.textAlign = "left";
        context.textBaseline = "middle";
        for (const entry of entries) {
            context.fillStyle = entry.color;
            if (lines) {
                context.fillRect(right + 8, Math.round(y + rowHeight / 2) - 1, 14, 3);
            } else {
                context.fillRect(right + 8 + 2, Math.round(y + rowHeight / 2) - 5, 10, 10);
            }
            context.fillStyle = "#000000";
            context.fillText(entry.name, right + 8 + 14 + 4, y + rowHeight / 2);
            y += rowHeight;
        }
    }

    // The axes, grid, labels and the series of every Cartesian type.
    static renderCartesian(context, model, plot, measure) {
        const {left, right, top, bottom, scale, lineHeight, horizontal} = plot;
        const type = model.type;
        const kind = this.kind(type);
        const depth = model.threeD ? this.DEPTH : 0;
        const columnCount = model.columns.length;
        const range = scale.max - scale.min;
        const rowOf = value => bottom - (value - scale.min) / range * (bottom - top);
        const colOf = value => left + (value - scale.min) / range * (right - left);
        const categoryWidth = (right - left) / columnCount;
        const categoryHeight = (bottom - top) / columnCount;
        // Where the point of category index with the value sits on the plot.
        const place = horizontal
            ? (index, value) => ({x: colOf(value), y: bottom - (index + 0.5) * categoryHeight})
            : (index, value) => ({x: left + (index + 0.5) * categoryWidth, y: rowOf(value)});
        const baseline = horizontal ? colOf(0) : rowOf(0);
        const offsetX = depth;
        const offsetY = -depth;
        context.font = this.labelFont();
        context.textBaseline = "middle";

        // 3D back wall
        if (depth > 0) {
            context.fillStyle = "#f2f2f2";
            context.fillRect(left + offsetX, top + offsetY, right - left, bottom - top);
            context.fillStyle = this.GRID_COLOR;
            context.beginPath();
            context.moveTo(left, bottom);
            context.lineTo(left + offsetX, bottom + offsetY);
            context.lineTo(right + offsetX, bottom + offsetY);
            context.lineTo(right, bottom);
            context.closePath();
            context.fill();
        }

        // Grid, value ticks and labels
        for (let index = 0; index <= scale.count; ++index) {
            const value = scale.min + index * scale.step;
            if (horizontal) {
                const x = Math.round(colOf(value));
                if (index > 0) {
                    context.fillStyle = this.GRID_COLOR;
                    context.fillRect(x + offsetX, top + offsetY, 1, bottom - top);
                }
                context.fillStyle = "#000000";
                context.fillRect(x, bottom, 1, 3);
                context.textAlign = "center";
                context.fillText(plot.labels[index], x, bottom + 6 + lineHeight / 2);
            } else {
                const y = Math.round(rowOf(value));
                if (index > 0) {
                    context.fillStyle = this.GRID_COLOR;
                    context.fillRect(left + 1 + offsetX, y + offsetY, right - left, 1);
                }
                context.fillStyle = "#000000";
                context.fillRect(left - 3, y, 3, 1);
                context.textAlign = "right";
                context.fillText(plot.labels[index], left - 6, y);
            }
        }
        for (let index = 1; index < columnCount; ++index) {
            context.fillStyle = this.GRID_COLOR;
            if (horizontal) {
                context.fillRect(left + 1 + offsetX, Math.round(bottom - index * categoryHeight) + offsetY, right - left, 1);
            } else {
                context.fillRect(Math.round(left + index * categoryWidth) + offsetX, top + offsetY, 1, bottom - top);
            }
        }

        // Axes and category ticks
        context.fillStyle = "#000000";
        context.fillRect(left, top, 1, bottom - top + 1);
        context.fillRect(left, bottom, right - left + 1, 1);
        for (let index = 1; index <= columnCount; ++index) {
            if (horizontal) {
                context.fillRect(left - 3, Math.round(bottom - index * categoryHeight), 3, 1);
            } else {
                context.fillRect(Math.round(left + index * categoryWidth), bottom, 1, 3);
            }
        }

        // Category labels; when they would touch, every k-th is shown.
        if (horizontal) {
            const stride = Math.max(1, Math.ceil((lineHeight + 2) / categoryHeight));
            context.textAlign = "right";
            for (let index = 0; index < columnCount; index += stride) {
                context.fillText(model.columns[index], left - 6, bottom - (index + 0.5) * categoryHeight);
            }
        } else {
            const widest = Math.max(...model.columns.map(label => measure(label)));
            const stride = Math.max(1, Math.ceil((widest + 4) / categoryWidth));
            context.textAlign = "center";
            for (let index = 0; index < columnCount; index += stride) {
                context.fillText(model.columns[index], left + (index + 0.5) * categoryWidth, bottom + 6 + lineHeight / 2);
            }
        }

        // Series
        // (markers are not clipped: one at the axis maximum would be cut in half)
        context.save();
        if (kind !== "point") {
            context.beginPath();
            context.rect(left, top - 2 - depth, right - left + 2 + depth, bottom - top + 4 + depth);
            context.clip();
        }
        context.lineJoin = "round";
        context.lineCap = "round";
        const seriesCount = model.series.length;
        let largest = 0;
        for (const series of model.series) {
            for (const value of series.values) {
                if (value !== null) {
                    largest = Math.max(largest, Math.abs(value));
                }
            }
        }
        model.series.forEach((series, seriesIndex) => {
            // Runs of consecutive points (a missing point ends a run).
            const runs = [];
            let run = null;
            series.values.forEach((value, index) => {
                if (value === null) {
                    run = null;
                } else {
                    if (run === null) {
                        run = [];
                        runs.push(run);
                    }
                    run.push({...place(index, value), value, index});
                }
            });
            if (kind === "bar") {
                this.drawBars(context, model, plot, series, seriesIndex, seriesCount, baseline, rowOf, colOf, depth);
            } else if (kind === "area") {
                this.drawAreas(context, model, runs, series.color, baseline, depth);
            } else if (kind === "point") {
                this.drawMarkers(context, type, runs, series.color, largest);
            } else {
                this.drawLines(context, type, runs, series.color, depth);
            }
        });
        context.restore();
    }

    // Traces the path through the points. The path is already at points[0].
    static trace(context, points, mode) {
        if (mode === "spline") {
            for (let index = 0; index < points.length - 1; ++index) {
                const before = points[Math.max(0, index - 1)];
                const from = points[index];
                const to = points[index + 1];
                const after = points[Math.min(points.length - 1, index + 2)];
                context.bezierCurveTo(
                    from.x + (to.x - before.x) / 6, from.y + (to.y - before.y) / 6,
                    to.x - (after.x - from.x) / 6, to.y - (after.y - from.y) / 6,
                    to.x, to.y
                );
            }
        } else if (mode === "step") {
            for (let index = 1; index < points.length; ++index) {
                context.lineTo(points[index].x, points[index - 1].y);
                context.lineTo(points[index].x, points[index].y);
            }
        } else {
            for (let index = 1; index < points.length; ++index) {
                context.lineTo(points[index].x, points[index].y);
            }
        }
    }

    static drawLines(context, type, runs, color, depth) {
        const mode = this.mode(type);
        context.lineWidth = type === "fastLine" ? 1 : this.LINE_WIDTH;
        if (depth > 0) {
            // The line's depth: a darker ribbon behind it
            context.fillStyle = this.shade(color, 0.6);
            for (const points of runs) {
                for (let index = 0; index < points.length - 1; ++index) {
                    const from = points[index];
                    const to = points[index + 1];
                    context.beginPath();
                    context.moveTo(from.x, from.y);
                    context.lineTo(to.x, to.y);
                    context.lineTo(to.x + depth, to.y - depth);
                    context.lineTo(from.x + depth, from.y - depth);
                    context.closePath();
                    context.fill();
                }
            }
        }
        context.strokeStyle = color;
        context.beginPath();
        for (const points of runs) {
            context.moveTo(points[0].x, points[0].y);
            // A single point still gets a dot (round cap).
            context.lineTo(points[0].x, points[0].y);
            this.trace(context, points, mode);
        }
        context.stroke();
    }

    static drawMarkers(context, type, runs, color, largest) {
        context.fillStyle = color;
        for (const points of runs) {
            for (const point of points) {
                context.beginPath();
                if (type === "fastPoint") {
                    context.rect(point.x - 1.5, point.y - 1.5, 3, 3);
                } else if (type === "bubble") {
                    // The bubble's area follows the point's value.
                    const radius = 5 + 15 * Math.sqrt(largest === 0 ? 0 : Math.abs(point.value) / largest);
                    context.globalAlpha = 0.8;
                    context.arc(point.x, point.y, radius, 0, Math.PI * 2);
                    context.fill();
                    context.globalAlpha = 1;
                    context.lineWidth = 1;
                    context.strokeStyle = this.shade(color, 0.6);
                    context.stroke();
                    continue;
                } else {
                    context.arc(point.x, point.y, 4, 0, Math.PI * 2);
                }
                context.fill();
            }
        }
    }

    static drawAreas(context, model, runs, color, baseline, depth) {
        const mode = this.mode(model.type);
        const range = model.type === "range" || model.type === "splineRange";
        for (const points of runs) {
            const first = points[0];
            const last = points[points.length - 1];
            if (depth > 0) {
                context.fillStyle = this.shade(color, 0.6);
                for (let index = 0; index < points.length - 1; ++index) {
                    const from = points[index];
                    const to = points[index + 1];
                    context.beginPath();
                    context.moveTo(from.x, from.y);
                    context.lineTo(to.x, to.y);
                    context.lineTo(to.x + depth, to.y - depth);
                    context.lineTo(from.x + depth, from.y - depth);
                    context.closePath();
                    context.fill();
                }
            }
            context.beginPath();
            context.moveTo(first.x, baseline);
            context.lineTo(first.x, first.y);
            this.trace(context, points, mode);
            context.lineTo(last.x, baseline);
            context.closePath();
            context.fillStyle = color;
            context.fill();
            if (range) {
                context.lineWidth = 1;
                context.strokeStyle = this.shade(color, 0.6);
                context.stroke();
            }
        }
    }

    // One bar (column) per point, the series side by side in a category that
    // is 80% filled.
    static drawBars(context, model, plot, series, seriesIndex, seriesCount, baseline, rowOf, colOf, depth) {
        const {left, right, top, bottom, horizontal} = plot;
        const columnCount = model.columns.length;
        series.values.forEach((value, index) => {
            if (value === null) {
                return;
            }
            let x;
            let y;
            let w;
            let h;
            if (horizontal) {
                const category = (bottom - top) / columnCount;
                const bar = category * 0.8 / seriesCount;
                const edge = colOf(value);
                x = Math.min(edge, baseline);
                w = Math.abs(edge - baseline);
                y = bottom - index * category - category * 0.1 - (seriesIndex + 1) * bar;
                h = bar;
            } else {
                const category = (right - left) / columnCount;
                const bar = category * 0.8 / seriesCount;
                const edge = rowOf(value);
                x = left + index * category + category * 0.1 + seriesIndex * bar;
                w = bar;
                y = Math.min(edge, baseline);
                h = Math.abs(edge - baseline);
            }
            if (depth > 0) {
                // Top face and right face
                context.fillStyle = this.shade(series.color, 1.25);
                context.beginPath();
                context.moveTo(x, y);
                context.lineTo(x + depth, y - depth);
                context.lineTo(x + w + depth, y - depth);
                context.lineTo(x + w, y);
                context.closePath();
                context.fill();
                context.fillStyle = this.shade(series.color, 0.6);
                context.beginPath();
                context.moveTo(x + w, y);
                context.lineTo(x + w + depth, y - depth);
                context.lineTo(x + w + depth, y + h - depth);
                context.lineTo(x + w, y + h);
                context.closePath();
                context.fill();
            }
            context.fillStyle = series.color;
            context.fillRect(x, y, w, h);
        });
    }
}
