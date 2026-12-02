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

class ChartModel {

    static MAX_SERIES = 20;
    static MAX_COLUMNS = 50;
    static MAX_TEXT = 200;
    static MAX_ABS_VALUE = 1e15;
    static PALETTE = ["#ff0000", "#1e90ff", "#008000", "#ffa500", "#800080", "#a52a2a", "#008080", "#ff1493"];

    // The chart types of BBChart ChartBuilder's list: every SeriesChartType
    // except the ones the constructor filters out (PointAndFigure, Kagi,
    // ErrorBar, Renko, the stacked types, ThreeLineBreak, RangeBar,
    // RangeColumn, BoxPlot, Candlestick, Stock), in the list's order (sorted
    // ordinally by the split-camel-case name). source is the enum name.
    static TYPES = [
        {id: "area", name: "Area", source: "Area"},
        {id: "bar", name: "Bar", source: "Bar"},
        {id: "bubble", name: "Bubble", source: "Bubble"},
        {id: "column", name: "Column", source: "Column"},
        {id: "doughnut", name: "Doughnut", source: "Doughnut"},
        {id: "fastLine", name: "Fast Line", source: "FastLine"},
        {id: "fastPoint", name: "Fast Point", source: "FastPoint"},
        {id: "funnel", name: "Funnel", source: "Funnel"},
        {id: "line", name: "Line", source: "Line"},
        {id: "pie", name: "Pie", source: "Pie"},
        {id: "point", name: "Point", source: "Point"},
        {id: "polar", name: "Polar", source: "Polar"},
        {id: "pyramid", name: "Pyramid", source: "Pyramid"},
        {id: "radar", name: "Radar", source: "Radar"},
        {id: "range", name: "Range", source: "Range"},
        {id: "spline", name: "Spline", source: "Spline"},
        {id: "splineArea", name: "Spline Area", source: "SplineArea"},
        {id: "splineRange", name: "Spline Range", source: "SplineRange"},
        {id: "stepLine", name: "Step Line", source: "StepLine"}
    ];

    static isType(type) {
        return this.TYPES.some(entry => entry.id === type);
    }

    // The plugin's "pie like" types (ChartBuilder: Doughnut 18, Funnel 33,
    // Pie 17, Pyramid 34): one series of named points; the axis titles are
    // hidden and the key lists the points.
    static isPieLike(type) {
        return type === "pie" || type === "doughnut" || type === "funnel" || type === "pyramid";
    }

    // Pie and Doughnut also have the Explode list and value labels.
    static hasExplode(type) {
        return type === "pie" || type === "doughnut";
    }

    // The plugin's built-in starting chart (BBChart ChartBuilder.InitializeComponent):
    // type Line, no title, no axis titles, no key, a "Red Series" (4, 10, 50 over
    // Sunday, Monday, Tuesday) and a "Blue Series" (30, 70 - no third point).
    // The values are stored as plain data instead of the plugin's WinForms
    // serializer XML. A missing point is null; only trailing points can be
    // missing, as in the plugin (an earlier gap is filled with 0 when a later
    // cell is set). pointColors are the colors of the points (columns) of a
    // pie like chart (the plugin picks random ones and keeps them across type
    // changes; here they come from the palette); explode lists the exploded
    // points of a Pie or Doughnut by column index.
    static defaults() {
        return {
            title: "",
            type: "line",
            threeD: false,
            key: false,
            xTitle: "",
            yTitle: "",
            columns: ["Sunday", "Monday", "Tuesday"],
            pointColors: [this.PALETTE[0], this.PALETTE[1], this.PALETTE[2]],
            explode: [],
            series: [
                {name: "Red Series", color: "#ff0000", values: [4, 10, 50]},
                {name: "Blue Series", color: "#1e90ff", values: [30, 70]}
            ]
        };
    }

    // Number input as the plugin's double.TryParse accepts it (en-US): an
    // optional sign, digits with optional thousands separators, a decimal
    // fraction and an exponent. NaN and infinities are refused, as is anything
    // beyond +-1e15 (the chart could not be drawn). Returns NaN when invalid.
    static parseNumber(text) {
        const trimmed = String(text).trim();
        const plain = /^[+-]?(\d+|\d{1,3}(,\d{3})+)(\.\d*)?([eE][+-]?\d+)?$/;
        const fraction = /^[+-]?\.\d+([eE][+-]?\d+)?$/;
        if (!plain.test(trimmed) && !fraction.test(trimmed)) {
            return NaN;
        }
        const value = Number(trimmed.replace(/,/g, ""));
        if (!Number.isFinite(value) || Math.abs(value) > this.MAX_ABS_VALUE) {
            return NaN;
        }
        return value;
    }

    static formatNumber(value) {
        if (value === null || value === undefined || !Number.isFinite(value)) {
            return "";
        }
        return String(+value.toPrecision(12));
    }

    static cleanText(value, fallback) {
        const text = typeof value === "string" ? value : fallback;
        return text.slice(0, this.MAX_TEXT);
    }

    static cleanColor(value, index) {
        if (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)) {
            return value.toLowerCase();
        }
        return this.PALETTE[index % this.PALETTE.length];
    }

    // A clean copy of any stored value: wrong types fall back to the default,
    // non-finite points become missing, trailing missing points are dropped and
    // every series is at most as long as the column list.
    static normalize(input) {
        const base = this.defaults();
        const source = input !== null && typeof input === "object" ? input : {};
        let columns = Array.isArray(source.columns)
            ? source.columns.slice(0, this.MAX_COLUMNS).map(label => this.cleanText(label, "Untitled"))
            : base.columns;
        let series = Array.isArray(source.series) && source.series.length > 0
            ? source.series.slice(0, this.MAX_SERIES)
            : base.series;
        series = series.map((entry, index) => {
            const raw = entry !== null && typeof entry === "object" && Array.isArray(entry.values) ? entry.values : [];
            const values = raw.slice(0, this.MAX_COLUMNS).map(value =>
                typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= this.MAX_ABS_VALUE
                    ? value : null);
            while (values.length > 0 && values[values.length - 1] === null) {
                values.pop();
            }
            return {
                name: this.cleanText(entry !== null && typeof entry === "object" ? entry.name : "", "Series " + (index + 1))
                    .trim() || "Series " + (index + 1),
                color: this.cleanColor(entry !== null && typeof entry === "object" ? entry.color : "", index),
                values
            };
        });
        const longest = Math.max(...series.map(entry => entry.values.length));
        while (columns.length < Math.max(1, longest)) {
            columns.push("Untitled");
        }
        columns = columns.slice(0, this.MAX_COLUMNS);
        for (const entry of series) {
            entry.values = entry.values.slice(0, columns.length);
        }
        const storedColors = Array.isArray(source.pointColors) ? source.pointColors : [];
        const pointColors = columns.map((label, index) => this.cleanColor(storedColors[index], index));
        const storedExplode = Array.isArray(source.explode) ? source.explode : [];
        const explode = Array.from(new Set(storedExplode.filter(index =>
            Number.isInteger(index) && index >= 0 && index < columns.length))).sort((a, b) => a - b);
        return {
            title: this.cleanText(source.title, "").trim(),
            type: this.isType(source.type) ? source.type : "line",
            threeD: source.threeD === true,
            key: source.key === true,
            xTitle: this.cleanText(source.xTitle, ""),
            yTitle: this.cleanText(source.yTitle, ""),
            columns,
            pointColors,
            explode,
            series
        };
    }

    // The plugin's rule for a point edit: setting a later cell fills the empty
    // cells before it with 0.
    static setPoint(model, seriesIndex, columnIndex, value) {
        const values = model.series[seriesIndex].values;
        while (values.length < columnIndex) {
            values.push(0);
        }
        values[columnIndex] = value;
    }

    // A series name must be unique: "Name 2", "Name 3" ... as in the plugin.
    static uniqueName(model, wanted, ignoreIndex) {
        const taken = name => model.series.some((entry, index) => index !== ignoreIndex && entry.name === name);
        let name = wanted;
        let counter = 2;
        while (taken(name)) {
            name = wanted + " " + counter;
            ++counter;
        }
        return name;
    }

    static addSeries(model) {
        if (model.series.length >= this.MAX_SERIES) {
            return false;
        }
        const index = model.series.length;
        model.series.push({
            name: this.uniqueName(model, "Series " + (index + 1), -1),
            color: this.PALETTE[index % this.PALETTE.length],
            values: []
        });
        return true;
    }

    static removeSeries(model, index) {
        if (model.series.length <= 1) {
            return false;
        }
        model.series.splice(index, 1);
        return true;
    }

    static addColumn(model) {
        if (model.columns.length >= this.MAX_COLUMNS) {
            return false;
        }
        model.columns.push("Untitled");
        model.pointColors.push(this.PALETTE[(model.columns.length - 1) % this.PALETTE.length]);
        return true;
    }

    static removeColumn(model, index) {
        if (model.columns.length <= 1) {
            return false;
        }
        model.columns.splice(index, 1);
        model.pointColors.splice(index, 1);
        model.explode = model.explode.filter(entry => entry !== index).map(entry => entry > index ? entry - 1 : entry);
        for (const entry of model.series) {
            if (index < entry.values.length) {
                entry.values.splice(index, 1);
            }
        }
        return true;
    }
}
