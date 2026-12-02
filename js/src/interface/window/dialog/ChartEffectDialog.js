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

class ChartEffectDialog {

    static PREVIEW_WIDTH = 400;
    static PREVIEW_HEIGHT = 260;

    // The settings dialog of Effects > Render > Chart or Graph (after the
    // BBChart ChartBuilder and ChartDataForm). options is what
    // BitmapEffectAction hands to a definition's configure hook; the promise
    // resolves with the validated chart values on OK and null on Cancel.
    // Point, name and column edits are validated when they are committed (the
    // field loses focus or Enter is pressed): an invalid entry is put back to
    // the previous text with a message and does not change the chart.
    static open(options) {
        return new Promise(resolve => {
            const model = ChartModel.normalize(options.values);
            const bounds = options.selectionBounds || {x: 0, y: 0, width: options.width, height: options.height};
            let previewEnabled = true;
            let previewTimer = null;
            let closed = false;
            let mover = null;
            let message = null;
            let table = null;
            let preview = null;
            let explodeRow = null;
            let explodeList = null;
            let addSeriesButton = null;
            let addColumnButton = null;
            const axisRows = [];
            const inputs = [];

            const showMessage = (text, error) => {
                message.textContent = text;
                message.dataset.error = error ? "true" : "false";
            };
            const drawPreview = () => {
                const scale = Math.min(
                    this.PREVIEW_WIDTH / Math.max(1, bounds.width),
                    this.PREVIEW_HEIGHT / Math.max(1, bounds.height),
                    1
                );
                preview.width = Math.max(1, Math.round(bounds.width * scale));
                preview.height = Math.max(1, Math.round(bounds.height * scale));
                const chart = ChartRenderer.render(model, Math.max(1, bounds.width), Math.max(1, bounds.height));
                const context = preview.getContext("2d");
                context.imageSmoothingQuality = "high";
                context.drawImage(chart, 0, 0, preview.width, preview.height);
            };
            const runPreview = () => {
                previewTimer = null;
                try {
                    drawPreview();
                    if (previewEnabled) {
                        options.preview(ChartModel.normalize(model));
                    } else {
                        options.showOriginal();
                    }
                } catch (error) {
                    console.error("Chart preview failed", error);
                }
            };
            const schedule = immediate => {
                if (previewTimer !== null) {
                    clearTimeout(previewTimer);
                }
                previewTimer = setTimeout(runPreview, immediate ? 0 : 40);
            };
            const finish = result => {
                if (closed) {
                    return;
                }
                closed = true;
                if (previewTimer !== null) {
                    clearTimeout(previewTimer);
                    previewTimer = null;
                }
                document.removeEventListener("keydown", onKeyDown, true);
                if (mover !== null) {
                    mover.destroy();
                }
                backdrop.remove();
                resolve(result);
            };
            const onKeyDown = event => {
                if (event.key === "Escape") {
                    event.preventDefault();
                    finish(null);
                }
            };

            // Registers a text input whose text is committed on change. read()
            // returns the text the model currently shows, commit(text) returns
            // the text to show afterwards, or null to reject the edit.
            const bindInput = (input, shown, commit) => {
                input.dataset.shown = shown();
                input.value = input.dataset.shown;
                input.commit = () => {
                    const text = commit(input.value);
                    input.classList.remove("invalid");
                    input.style.outline = "";
                    if (text === null) {
                        input.value = shown();
                        input.dataset.shown = input.value;
                        return false;
                    }
                    input.value = text;
                    input.dataset.shown = text;
                    return true;
                };
                input.onchange = () => {
                    if (input.commit()) {
                        syncPoints();
                        schedule(true);
                    }
                };
                inputs.push(input);
            };
            const pointText = (seriesIndex, columnIndex) =>
                ChartModel.formatNumber(model.series[seriesIndex].values[columnIndex]);
            const syncPoints = () => {
                for (const input of inputs) {
                    if (input.dataset.chart === "point") {
                        input.value = pointText(Number(input.dataset.series), Number(input.dataset.column));
                        input.dataset.shown = input.value;
                    }
                }
            };
            const commitPoint = (seriesIndex, columnIndex, text) => {
                const current = model.series[seriesIndex].values[columnIndex];
                if (text.trim() === "") {
                    if (current !== undefined && current !== null) {
                        showMessage(i18n("chartEffect.emptyValue"), true);
                        return null;
                    }
                    return "";
                }
                const value = ChartModel.parseNumber(text);
                if (Number.isNaN(value)) {
                    showMessage(i18n("chartEffect.invalidNumber", text.trim()), true);
                    return null;
                }
                ChartModel.setPoint(model, seriesIndex, columnIndex, value);
                showMessage("", false);
                return ChartModel.formatNumber(value);
            };
            const commitSeriesName = (seriesIndex, text) => {
                const name = text.trim();
                if (name === "") {
                    showMessage(i18n("chartEffect.emptyName"), true);
                    return null;
                }
                model.series[seriesIndex].name = ChartModel.uniqueName(model, name.slice(0, ChartModel.MAX_TEXT), seriesIndex);
                showMessage("", false);
                return model.series[seriesIndex].name;
            };
            const commitColumnName = (columnIndex, text) => {
                const name = text.trim();
                if (name === "") {
                    showMessage(i18n("chartEffect.emptyName"), true);
                    return null;
                }
                model.columns[columnIndex] = name.slice(0, ChartModel.MAX_TEXT);
                showMessage("", false);
                return model.columns[columnIndex];
            };

            const textButton = (label, name, onClick) => {
                const button = document.createElement("button");
                button.type = "button";
                button.textContent = label;
                button.dataset.chart = name;
                button.onclick = onClick;
                return button;
            };
            const textInput = (name, label) => {
                const input = document.createElement("input");
                input.type = "text";
                input.maxLength = ChartModel.MAX_TEXT;
                input.dataset.chart = name;
                input.setAttribute("aria-label", label);
                return input;
            };
            const structural = (done, failure) => {
                if (done) {
                    showMessage("", false);
                    buildTable();
                    schedule(true);
                } else {
                    showMessage(i18n(failure), true);
                }
            };
            // The pie like types show one row per point instead of a grid.
            const pieLike = () => ChartModel.isPieLike(model.type);
            const typeText = id => i18n("chartEffect.type" + id.charAt(0).toUpperCase() + id.slice(1));

            // The Explode list (Pie and Doughnut): one entry per point.
            const buildExplode = () => {
                explodeRow.style.display = ChartModel.hasExplode(model.type) ? "" : "none";
                explodeList.replaceChildren();
                model.columns.forEach((name, index) => {
                    const option = document.createElement("option");
                    option.value = index;
                    option.textContent = name;
                    option.selected = model.explode.includes(index);
                    explodeList.appendChild(option);
                });
            };

            // Shows only the controls the chosen type uses (as ChartBuilder does).
            const applyType = () => {
                const round = pieLike();
                for (const row of axisRows) {
                    row.style.display = round ? "none" : "";
                }
                addSeriesButton.style.display = round ? "none" : "";
                addColumnButton.textContent = i18n(round ? "chartEffect.addPoint" : "chartEffect.addColumn");
                buildTable();
            };

            // One row per point of a pie like chart: color, name, value, remove
            const buildPointTable = () => {
                const head = document.createElement("tr");
                {
                    for (const caption of ["", "chartEffect.pointName", "chartEffect.pointValueHeader", ""]) {
                        const cell = document.createElement("th");
                        cell.textContent = caption === "" ? "" : i18n(caption);
                        head.appendChild(cell);
                    }
                }
                table.appendChild(head);
                for (let column = 0; column < model.columns.length; ++column) {
                    const row = document.createElement("tr");
                    {
                        // Color
                        const colorCell = document.createElement("td");
                        {
                            const color = document.createElement("input");
                            color.type = "color";
                            color.dataset.chart = "point-color";
                            color.dataset.column = column;
                            color.value = model.pointColors[column];
                            color.setAttribute("aria-label", i18n("chartEffect.seriesColor"));
                            color.oninput = () => {
                                model.pointColors[column] = color.value;
                                schedule(false);
                            };
                            colorCell.appendChild(color);
                        }
                        row.appendChild(colorCell);

                        // Name
                        const nameCell = document.createElement("td");
                        {
                            const name = textInput("column-name", i18n("chartEffect.columnName"));
                            name.dataset.column = column;
                            name.style.width = "130px";
                            bindInput(name, () => model.columns[column], text => {
                                const done = commitColumnName(column, text);
                                buildExplode();
                                return done;
                            });
                            nameCell.appendChild(name);
                        }
                        row.appendChild(nameCell);

                        // Value
                        const valueCell = document.createElement("td");
                        {
                            const point = textInput("point", i18n("chartEffect.pointValue",
                                [model.series[0].name, model.columns[column]]));
                            point.dataset.series = 0;
                            point.dataset.column = column;
                            point.style.width = "100px";
                            point.style.textAlign = "right";
                            bindInput(point, () => pointText(0, column), text => commitPoint(0, column, text));
                            valueCell.appendChild(point);
                        }
                        row.appendChild(valueCell);

                        // Remove
                        const removeCell = document.createElement("td");
                        {
                            const remove = textButton("×", "remove-column", () => structural(
                                ChartModel.removeColumn(model, column), "chartEffect.lastColumn"));
                            remove.dataset.column = column;
                            remove.title = i18n("chartEffect.removeColumn");
                            remove.setAttribute("aria-label", i18n("chartEffect.removeColumn"));
                            removeCell.appendChild(remove);
                        }
                        row.appendChild(removeCell);
                    }
                    table.appendChild(row);
                }
            };

            // Rebuilds the data grid after a series or column was added or removed.
            const buildTable = () => {
                inputs.length = 0;
                table.replaceChildren();
                buildExplode();
                if (pieLike()) {
                    buildPointTable();
                    return;
                }

                // Header row: the column names and their remove buttons
                const head = document.createElement("tr");
                {
                    head.appendChild(document.createElement("th"));
                    head.appendChild(document.createElement("th"));
                    for (let column = 0; column < model.columns.length; ++column) {
                        const cell = document.createElement("th");
                        {
                            const name = textInput("column-name", i18n("chartEffect.columnName"));
                            name.dataset.column = column;
                            name.style.width = "86px";
                            bindInput(name, () => model.columns[column], text => commitColumnName(column, text));
                            cell.appendChild(name);

                            const remove = textButton("×", "remove-column", () => structural(
                                ChartModel.removeColumn(model, column), "chartEffect.lastColumn"));
                            remove.dataset.column = column;
                            remove.title = i18n("chartEffect.removeColumn");
                            remove.setAttribute("aria-label", i18n("chartEffect.removeColumn"));
                            cell.appendChild(remove);
                        }
                        head.appendChild(cell);
                    }
                    head.appendChild(document.createElement("th"));
                }
                table.appendChild(head);

                // One row per series: color, name, one value per column, remove
                for (let series = 0; series < model.series.length; ++series) {
                    const row = document.createElement("tr");
                    {
                        // Color
                        const colorCell = document.createElement("td");
                        {
                            const color = document.createElement("input");
                            color.type = "color";
                            color.dataset.chart = "series-color";
                            color.dataset.series = series;
                            color.value = model.series[series].color;
                            color.setAttribute("aria-label", i18n("chartEffect.seriesColor"));
                            color.oninput = () => {
                                model.series[series].color = color.value;
                                schedule(false);
                            };
                            colorCell.appendChild(color);
                        }
                        row.appendChild(colorCell);

                        // Name
                        const nameCell = document.createElement("td");
                        {
                            const name = textInput("series-name", i18n("chartEffect.seriesName"));
                            name.dataset.series = series;
                            name.style.width = "110px";
                            bindInput(name, () => model.series[series].name, text => commitSeriesName(series, text));
                            nameCell.appendChild(name);
                        }
                        row.appendChild(nameCell);

                        // Points
                        for (let column = 0; column < model.columns.length; ++column) {
                            const cell = document.createElement("td");
                            {
                                const point = textInput("point", i18n("chartEffect.pointValue",
                                    [model.series[series].name, model.columns[column]]));
                                point.dataset.series = series;
                                point.dataset.column = column;
                                point.style.width = "86px";
                                point.style.textAlign = "right";
                                bindInput(point, () => pointText(series, column), text => commitPoint(series, column, text));
                                point.oninput = () => {
                                    const empty = point.value.trim() === "";
                                    const invalid = !empty && Number.isNaN(ChartModel.parseNumber(point.value));
                                    point.classList.toggle("invalid", invalid);
                                    point.style.outline = invalid ? "2px solid #d32f2f" : "";
                                    if (invalid) {
                                        showMessage(i18n("chartEffect.invalidNumber", point.value.trim()), true);
                                    } else {
                                        showMessage("", false);
                                    }
                                };
                                cell.appendChild(point);
                            }
                            row.appendChild(cell);
                        }

                        // Remove
                        const removeCell = document.createElement("td");
                        {
                            const remove = textButton("×", "remove-series", () => structural(
                                ChartModel.removeSeries(model, series), "chartEffect.lastSeries"));
                            remove.dataset.series = series;
                            remove.title = i18n("chartEffect.removeSeries");
                            remove.setAttribute("aria-label", i18n("chartEffect.removeSeries"));
                            removeCell.appendChild(remove);
                        }
                        row.appendChild(removeCell);
                    }
                    table.appendChild(row);
                }
            };

            // Dialog frame
            const backdrop = document.createElement("div");
            backdrop.className = "app-dialog-backdrop";
            if (isApp) {
                backdrop.classList.add("dialog-backdrop-app");
            }
            const dialog = document.createElement("form");
            dialog.className = "app-dialog effect-config-dialog plugin-custom-effect-dialog effect-chart-dialog";
            dialog.noValidate = true;
            const {element: titleBar, close} = EffectConfigDialog.createTitleBar(options);
            const content = document.createElement("div");
            content.className = "effect-config-content plugin-custom-effect-content";
            {
                // Settings
                const toolbar = document.createElement("div");
                toolbar.className = "plugin-effect-toolbar";
                {
                    // Title
                    const titleRow = document.createElement("label");
                    titleRow.className = "effect-config-row";
                    {
                        titleRow.appendChild(document.createTextNode(i18n("chartEffect.title")));
                        const title = textInput("title", i18n("chartEffect.title"));
                        title.value = model.title;
                        title.oninput = () => {
                            model.title = title.value;
                            schedule(false);
                        };
                        titleRow.appendChild(title);
                    }
                    toolbar.appendChild(titleRow);

                    // Type
                    const typeRow = document.createElement("label");
                    typeRow.className = "effect-config-row";
                    {
                        typeRow.appendChild(document.createTextNode(i18n("chartEffect.type")));
                        const type = document.createElement("select");
                        type.dataset.chart = "type";
                        {
                            for (const entry of ChartModel.TYPES) {
                                const option = document.createElement("option");
                                option.value = entry.id;
                                option.textContent = typeText(entry.id);
                                type.appendChild(option);
                            }
                        }
                        type.value = model.type;
                        type.onchange = () => {
                            model.type = type.value;
                            showMessage("", false);
                            applyType();
                            schedule(true);
                        };
                        typeRow.appendChild(type);
                    }
                    toolbar.appendChild(typeRow);

                    // 3D
                    const threeDRow = document.createElement("label");
                    threeDRow.className = "effect-config-checkbox";
                    {
                        const threeD = document.createElement("input");
                        threeD.type = "checkbox";
                        threeD.dataset.chart = "three-d";
                        threeD.checked = model.threeD;
                        threeD.onchange = () => {
                            model.threeD = threeD.checked;
                            schedule(true);
                        };
                        threeDRow.append(threeD, document.createTextNode(i18n("chartEffect.threeD")));
                    }
                    toolbar.appendChild(threeDRow);

                    // Key
                    const keyRow = document.createElement("label");
                    keyRow.className = "effect-config-checkbox";
                    {
                        const key = document.createElement("input");
                        key.type = "checkbox";
                        key.dataset.chart = "key";
                        key.checked = model.key;
                        key.onchange = () => {
                            model.key = key.checked;
                            schedule(true);
                        };
                        keyRow.append(key, document.createTextNode(i18n("chartEffect.key")));
                    }
                    toolbar.appendChild(keyRow);

                    // Axis titles
                    for (const [name, property, caption] of [
                        ["x-title", "xTitle", "chartEffect.xAxis"],
                        ["y-title", "yTitle", "chartEffect.yAxis"]
                    ]) {
                        const axisRow = document.createElement("label");
                        axisRow.className = "effect-config-row";
                        {
                            axisRow.appendChild(document.createTextNode(i18n(caption)));
                            const axis = textInput(name, i18n(caption));
                            axis.value = model[property];
                            axis.oninput = () => {
                                model[property] = axis.value;
                                schedule(false);
                            };
                            axisRow.appendChild(axis);
                        }
                        axisRows.push(axisRow);
                        toolbar.appendChild(axisRow);
                    }

                    // Explode (Pie and Doughnut)
                    explodeRow = document.createElement("label");
                    explodeRow.className = "effect-config-row";
                    {
                        explodeRow.appendChild(document.createTextNode(i18n("chartEffect.explode")));
                        explodeList = document.createElement("select");
                        explodeList.multiple = true;
                        explodeList.size = 3;
                        explodeList.dataset.chart = "explode";
                        explodeList.onchange = () => {
                            model.explode = Array.from(explodeList.selectedOptions).map(option => Number(option.value));
                            schedule(true);
                        };
                        explodeRow.appendChild(explodeList);
                    }
                    toolbar.appendChild(explodeRow);
                }
                content.appendChild(toolbar);

                // Preview
                preview = document.createElement("canvas");
                preview.dataset.chart = "preview";
                preview.style.alignSelf = "center";
                preview.style.border = "1px solid var(--pdn-control-border)";
                content.appendChild(preview);

                // Data
                const data = document.createElement("section");
                {
                    const heading = document.createElement("strong");
                    heading.textContent = i18n("chartEffect.data");
                    data.appendChild(heading);

                    const scroller = document.createElement("div");
                    scroller.style.overflow = "auto";
                    scroller.style.maxHeight = "190px";
                    {
                        table = document.createElement("table");
                        table.dataset.chart = "data";
                        scroller.appendChild(table);
                    }
                    data.appendChild(scroller);

                    // Actions
                    const actions = document.createElement("div");
                    actions.style.display = "flex";
                    actions.style.gap = "8px";
                    actions.style.marginTop = "6px";
                    {
                        addSeriesButton = textButton(i18n("chartEffect.addSeries"), "add-series",
                            () => structural(ChartModel.addSeries(model), "chartEffect.limit"));
                        actions.appendChild(addSeriesButton);
                        addColumnButton = textButton(i18n("chartEffect.addColumn"), "add-column",
                            () => structural(ChartModel.addColumn(model), "chartEffect.limit"));
                        actions.appendChild(addColumnButton);
                    }
                    data.appendChild(actions);

                    // Message
                    message = document.createElement("p");
                    message.className = "effect-config-notice";
                    message.dataset.chart = "message";
                    message.setAttribute("role", "alert");
                    message.dataset.error = "false";
                    message.style.minHeight = "1.2em";
                    message.style.margin = "4px 0 0";
                    data.appendChild(message);
                }
                content.appendChild(data);
            }
            applyType();
            const {element: footer, cancel} = EffectConfigDialog.createFooter(null, enabled => {
                previewEnabled = enabled;
                schedule(true);
            });

            close.onclick = cancel.onclick = () => finish(null);
            backdrop.onclick = event => {
                if (event.target === backdrop) {
                    finish(null);
                }
            };
            dialog.onsubmit = event => {
                event.preventDefault();
                // A cell still holding text that was never committed (Enter was
                // pressed or OK clicked straight after typing) is validated now;
                // an invalid one is put back and the dialog stays open.
                let accepted = true;
                for (const input of inputs) {
                    if (input.value !== input.dataset.shown && !input.commit()) {
                        accepted = false;
                    }
                }
                if (!accepted) {
                    return;
                }
                finish(ChartModel.normalize(model));
            };
            dialog.append(titleBar, content, footer);
            backdrop.appendChild(dialog);
            document.body.appendChild(backdrop);
            mover = new DialogMover(dialog, titleBar, backdrop);
            document.addEventListener("keydown", onKeyDown, true);
            schedule(true);
        });
    }
}
