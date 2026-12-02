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

class ChartRadialRenderer {

    static DOUGHNUT_HOLE = 0.6;
    static EXPLODE = 0.12;
    static SQUASH_3D = 0.6;
    static THICKNESS_3D = 14;
    static NECK_WIDTH = 0.3;
    static NECK_START = 0.7;
    static SLICE_GAP = 2;

    // The first series' values over the columns, as the pie like types use
    // them: a negative or missing value has no slice.
    static slices(model) {
        const total = {sum: 0};
        const entries = model.columns.map((name, index) => {
            const value = model.series[0].values[index];
            const size = value === null || value === undefined || value < 0 ? 0 : value;
            total.sum += size;
            return {name, value: size, color: model.pointColors[index], index};
        });
        return {entries, total: total.sum};
    }

    // Pie, Doughnut, Funnel and Pyramid in the free area of the plot.
    static renderPieLike(context, model, plot) {
        const {entries, total} = this.slices(model);
        if (total <= 0) {
            return;
        }
        if (model.type === "pie" || model.type === "doughnut") {
            this.renderRound(context, model, plot, entries, total);
        } else {
            this.renderStacked(context, model, plot, entries, total);
        }
    }

    // The first slice starts at 12 o'clock and the slices run clockwise.
    static renderRound(context, model, plot, entries, total) {
        const doughnut = model.type === "doughnut";
        const squash = model.threeD ? this.SQUASH_3D : 1;
        const thickness = model.threeD ? this.THICKNESS_3D : 0;
        const width = plot.right - plot.left;
        const height = plot.bottom - plot.top;
        const exploded = new Set(model.explode);
        let radius = Math.min(width / 2, (height - thickness) / (2 * squash)) - 4;
        const push = exploded.size > 0 ? radius * this.EXPLODE : 0;
        radius -= push;
        const centerX = plot.left + width / 2;
        const centerY = plot.top + (height - thickness) / 2;
        let start = -Math.PI / 2;
        const slices = [];
        for (const entry of entries) {
            if (entry.value > 0) {
                const sweep = entry.value / total * Math.PI * 2;
                const middle = start + sweep / 2;
                const away = exploded.has(entry.index) ? push : 0;
                slices.push({
                    entry, start, end: start + sweep, middle,
                    x: centerX + Math.cos(middle) * away,
                    y: centerY + Math.sin(middle) * away * squash
                });
                start += sweep;
            }
        }
        const fill = (slice, dy, factor) => {
            context.save();
            context.translate(slice.x, slice.y + dy);
            context.scale(1, squash);
            context.beginPath();
            if (doughnut) {
                context.arc(0, 0, radius, slice.start, slice.end);
                context.arc(0, 0, radius * this.DOUGHNUT_HOLE, slice.end, slice.start, true);
            } else {
                context.moveTo(0, 0);
                context.arc(0, 0, radius, slice.start, slice.end);
            }
            context.closePath();
            context.fillStyle = factor === 1 ? slice.entry.color : ChartRenderer.shade(slice.entry.color, factor);
            context.fill();
            context.restore();
        };
        // The 3D thickness: the same slices lower, darker
        for (let dy = thickness; dy > 0; dy -= 1) {
            for (const slice of slices) {
                fill(slice, dy, 0.6);
            }
        }
        for (const slice of slices) {
            fill(slice, 0, 1);
        }
        // Value labels (the key switches them on, as in the plugin)
        if (model.key) {
            context.font = "bold " + ChartRenderer.LABEL_EM + "px " + ChartRenderer.FONT_FAMILY;
            context.textAlign = "center";
            context.textBaseline = "middle";
            context.lineWidth = 3;
            context.strokeStyle = "#ffffff";
            context.fillStyle = "#000000";
            for (const slice of slices) {
                const at = radius * (doughnut ? (1 + this.DOUGHNUT_HOLE) / 2 : 0.65);
                const text = ChartModel.formatNumber(slice.entry.value);
                const x = slice.x + Math.cos(slice.middle) * at;
                const y = slice.y + Math.sin(slice.middle) * at * squash;
                context.strokeText(text, x, y);
                context.fillText(text, x, y);
            }
            context.font = ChartRenderer.labelFont();
        }
    }

    // Funnel (wide at the top, a straight neck below) and Pyramid (apex at
    // the top): the first point is at the top and a slice is as high as its
    // share of the total.
    static renderStacked(context, model, plot, entries, total) {
        const funnel = model.type === "funnel";
        const width = (plot.right - plot.left) * 0.9;
        const centerX = (plot.left + plot.right) / 2;
        const top = plot.top + 2;
        const height = plot.bottom - plot.top - 4;
        const neckAt = height * this.NECK_START;
        const widthAt = y => {
            if (!funnel) {
                return width * y / height;
            }
            return y >= neckAt ? width * this.NECK_WIDTH : width - (width - width * this.NECK_WIDTH) * y / neckAt;
        };
        const shown = entries.filter(entry => entry.value > 0);
        let consumed = 0;
        shown.forEach((entry, order) => {
            const from = consumed / total * height + (order === 0 ? 0 : this.SLICE_GAP / 2);
            consumed += entry.value;
            const to = consumed / total * height - (order === shown.length - 1 ? 0 : this.SLICE_GAP / 2);
            if (to > from) {
                const ys = [from];
                if (funnel && from < neckAt && neckAt < to) {
                    ys.push(neckAt);
                }
                ys.push(to);
                context.beginPath();
                for (const y of ys) {
                    context.lineTo(centerX + widthAt(y) / 2, top + y);
                }
                for (const y of ys.slice().reverse()) {
                    context.lineTo(centerX - widthAt(y) / 2, top + y);
                }
                context.closePath();
                context.fillStyle = entry.color;
                context.fill();
            }
        });
    }

    // Radar (the series are closed, translucent polygons) and Polar (open
    // lines): the categories are spread evenly around the circle from 12
    // o'clock, clockwise; the value runs from the center (the axis minimum)
    // to the circle.
    static renderRadial(context, model, plot, measure) {
        const polar = model.type === "polar";
        const count = model.columns.length;
        const widest = Math.max(...model.columns.map(label => measure(label)));
        const width = plot.right - plot.left;
        const height = plot.bottom - plot.top;
        const radius = Math.max(8, Math.min((width - 2 * (widest + 8)) / 2, (height - 2 * (plot.lineHeight + 4)) / 2));
        const centerX = plot.left + width / 2;
        const centerY = plot.top + height / 2;
        const scale = ChartRenderer.scale(model, radius * 2);
        const range = scale.max - scale.min;
        const angleOf = index => index * Math.PI * 2 / count - Math.PI / 2;
        const distanceOf = value => (value - scale.min) / range * radius;

        // Rings and spokes
        context.lineWidth = 1;
        context.strokeStyle = ChartRenderer.GRID_COLOR;
        for (let ring = 1; ring <= scale.count; ++ring) {
            const distance = ring * scale.step / range * radius;
            context.beginPath();
            if (polar) {
                context.arc(centerX, centerY, distance, 0, Math.PI * 2);
            } else {
                for (let index = 0; index < count; ++index) {
                    context.lineTo(centerX + Math.cos(angleOf(index)) * distance, centerY + Math.sin(angleOf(index)) * distance);
                }
                context.closePath();
            }
            context.stroke();
        }
        context.beginPath();
        for (let index = 0; index < count; ++index) {
            context.moveTo(centerX, centerY);
            context.lineTo(centerX + Math.cos(angleOf(index)) * radius, centerY + Math.sin(angleOf(index)) * radius);
        }
        context.stroke();

        // The first spoke is the value axis: black, with the value labels
        context.fillStyle = "#000000";
        context.fillRect(Math.round(centerX), Math.round(centerY - radius), 1, Math.round(radius) + 1);
        context.textAlign = "left";
        context.textBaseline = "middle";
        for (let ring = 0; ring <= scale.count; ++ring) {
            const y = Math.round(centerY - ring * scale.step / range * radius);
            context.fillRect(Math.round(centerX) - 3, y, 3, 1);
            context.fillText(ChartModel.formatNumber(scale.min + ring * scale.step), centerX + 4, y - 1);
        }

        // Category labels around the circle
        for (let index = 0; index < count; ++index) {
            const cos = Math.cos(angleOf(index));
            const sin = Math.sin(angleOf(index));
            context.textAlign = cos > 0.3 ? "left" : cos < -0.3 ? "right" : "center";
            context.textBaseline = sin > 0.7 ? "top" : sin < -0.7 ? "bottom" : "middle";
            context.fillText(model.columns[index], centerX + cos * (radius + 6), centerY + sin * (radius + 6));
        }

        // Series
        context.lineJoin = "round";
        context.lineCap = "round";
        context.lineWidth = 2;
        for (const series of model.series) {
            const points = [];
            for (let index = 0; index < count; ++index) {
                const value = series.values[index];
                if (value !== null && value !== undefined) {
                    const distance = distanceOf(value);
                    points.push({x: centerX + Math.cos(angleOf(index)) * distance, y: centerY + Math.sin(angleOf(index)) * distance});
                } else if (!polar) {
                    // A missing radar point sits at the value 0
                    const distance = distanceOf(0);
                    points.push({x: centerX + Math.cos(angleOf(index)) * distance, y: centerY + Math.sin(angleOf(index)) * distance});
                }
            }
            if (points.length > 0) {
                context.beginPath();
                context.moveTo(points[0].x, points[0].y);
                context.lineTo(points[0].x, points[0].y);
                for (const point of points) {
                    context.lineTo(point.x, point.y);
                }
                if (!polar) {
                    context.closePath();
                    context.fillStyle = ChartRenderer.rgba(series.color, 0.35);
                    context.fill();
                }
                context.strokeStyle = series.color;
                context.stroke();
            }
        }
        context.textBaseline = "middle";
    }
}
