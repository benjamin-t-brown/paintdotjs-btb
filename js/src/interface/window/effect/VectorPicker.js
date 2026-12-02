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

// A thumbnail of the selection bounds with a movable "+" for a point whose
// coordinates run from -1 to 1 on both axes (the plugin vector control). The
// optional partner point is drawn faintly with a line to it, so the two
// endpoints of Level Horizon can be seen together.
class VectorPicker {

    static MAX_WIDTH = 220;
    static MAX_HEIGHT = 150;

    constructor(source, bounds, getPoint, getPartner, onChange) {
        this.source = source;
        this.bounds = bounds;
        this.getPoint = getPoint;
        this.getPartner = getPartner;
        this.onChange = onChange;

        this.canvas = null;
        this.thumbnail = null;
        this.dragging = false;
    }

    buildElement() {
        let bounds = this.bounds;
        let scale = Math.min(
            VectorPicker.MAX_WIDTH / Math.max(1, bounds.width),
            VectorPicker.MAX_HEIGHT / Math.max(1, bounds.height)
        );

        let canvas = document.createElement("canvas");
        canvas.className = "effect-vector-picker";
        canvas.width = Math.max(1, Math.round(bounds.width * scale));
        canvas.height = Math.max(1, Math.round(bounds.height * scale));
        canvas.tabIndex = 0;
        {
            canvas.onpointerdown = event => this.onPointerDown(event);
            canvas.onpointermove = event => this.onPointerMove(event);
            canvas.onpointerup = event => this.onPointerUp(event);
            canvas.onpointercancel = event => this.onPointerUp(event);
            canvas.onkeydown = event => this.onKeyDown(event);
        }
        this.canvas = canvas;
        this.buildThumbnail();
        this.draw();
        return canvas;
    }

    buildThumbnail() {
        let thumbnail = document.createElement("canvas");
        thumbnail.width = this.canvas.width;
        thumbnail.height = this.canvas.height;
        if (this.source) {
            let full = document.createElement("canvas");
            full.width = this.source.width;
            full.height = this.source.height;
            full.getContext("2d").putImageData(this.source, 0, 0);
            let context = thumbnail.getContext("2d");
            context.imageSmoothingEnabled = true;
            context.imageSmoothingQuality = "high";
            context.drawImage(
                full, this.bounds.x, this.bounds.y, this.bounds.width, this.bounds.height,
                0, 0, thumbnail.width, thumbnail.height
            );
        }
        this.thumbnail = thumbnail;
    }

    isReadOnly() {
        return this.canvas.closest(".effect-config-readonly") !== null;
    }

    // Canvas position of a point in -1..1.
    toCanvas(point) {
        return {
            x: (point[0] + 1) / 2 * this.canvas.width,
            y: (point[1] + 1) / 2 * this.canvas.height
        };
    }

    draw() {
        let canvas = this.canvas;
        let context = canvas.getContext("2d");
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.drawImage(this.thumbnail, 0, 0);

        // Line to the other endpoint
        let point = this.toCanvas(this.getPoint());
        let partner = this.getPartner === null ? null : this.getPartner();
        if (partner !== null) {
            let other = this.toCanvas(partner);
            context.strokeStyle = "white";
            context.lineWidth = 3;
            context.beginPath();
            context.moveTo(point.x, point.y);
            context.lineTo(other.x, other.y);
            context.stroke();
            context.strokeStyle = "black";
            context.lineWidth = 1;
            context.setLineDash([4, 2]);
            context.stroke();
            context.setLineDash([]);

            // Other endpoint
            context.strokeStyle = "rgba(255, 255, 255, 0.8)";
            context.lineWidth = 3;
            context.beginPath();
            context.moveTo(other.x - 5, other.y);
            context.lineTo(other.x + 5, other.y);
            context.moveTo(other.x, other.y - 5);
            context.lineTo(other.x, other.y + 5);
            context.stroke();
        }

        // This endpoint
        for (let [color, width] of [["white", 4], ["red", 2]]) {
            context.strokeStyle = color;
            context.lineWidth = width;
            context.beginPath();
            context.moveTo(point.x - 8, point.y);
            context.lineTo(point.x + 8, point.y);
            context.moveTo(point.x, point.y - 8);
            context.lineTo(point.x, point.y + 8);
            context.stroke();
        }
    }

    static round(value) {
        return Math.round(Utility.clamp(value, -1, 1) * 1000) / 1000;
    }

    update(event) {
        let rect = this.canvas.getBoundingClientRect();
        let x = (event.clientX - rect.left) / rect.width * 2 - 1;
        let y = (event.clientY - rect.top) / rect.height * 2 - 1;
        this.onChange(VectorPicker.round(x), VectorPicker.round(y));
    }

    onPointerDown(event) {
        if (event.button !== 0 || this.isReadOnly()) {
            return;
        }
        this.dragging = true;
        this.canvas.setPointerCapture(event.pointerId);
        this.canvas.focus();
        this.update(event);
    }

    onPointerMove(event) {
        if (this.dragging) {
            this.update(event);
        }
    }

    onPointerUp(event) {
        if (!this.dragging) {
            return;
        }
        this.update(event);
        this.dragging = false;
        if (this.canvas.hasPointerCapture(event.pointerId)) {
            this.canvas.releasePointerCapture(event.pointerId);
        }
    }

    // Arrow keys move the point by 0.01 (0.1 with Shift).
    onKeyDown(event) {
        if (this.isReadOnly()) {
            return;
        }
        let step = event.shiftKey ? 0.1 : 0.01;
        let point = this.getPoint();
        let dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
        let dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
        if (dx === 0 && dy === 0) {
            return;
        }
        event.preventDefault();
        this.onChange(VectorPicker.round(point[0] + dx), VectorPicker.round(point[1] + dy));
    }
}
