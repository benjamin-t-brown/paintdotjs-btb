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

// The 54 entries of Creative Text Pro's Texture list (CreativeTextProEffectPlugin
// VariationOptions, in the plugin's order; `index` is the enum value the plugin
// tests in OnSetRenderInfo and Render). Each entry says how the plugin applies
// it and, for the plugin's bitmap textures, which original procedural material
// replaces the plugin's embedded PNG (see CreativeTextMaterial).
//   mode "none"      Normal: no texture.
//   mode "blend"     Subtle..Bright: the relief is blended with its own
//                    inverse (alpha scaled by the amount) with `blend`.
//   mode "burn"      Copper Solid / Gold Solid: Color Burn with a fixed color.
//   mode "texture"   a 278 x 278 wrapped bitmap composited with Overlay;
//                    `turn` marks the entries whose 90 degree rotation is a
//                    true rotation (plugin cases 19, 41, 42, 50, 51) instead
//                    of a transposition.
//   mode "clipboard" the clipboard image, same compositing.
class CreativeTextPreset {

    static ENTRIES = [
        {index: 0, key: "normal", label: "None", mode: "none"},
        {index: 1, key: "subtle", label: "Subtle", mode: "blend", blend: "overlay"},
        {index: 2, key: "dark", label: "Dark", mode: "blend", blend: "multiply"},
        {index: 3, key: "chrome", label: "Chrome", mode: "blend", blend: "difference"},
        {index: 4, key: "light", label: "Light", mode: "blend", blend: "lighten"},
        {index: 5, key: "bright", label: "Bright", mode: "blend", blend: "screen"},
        {index: 6, key: "copper", label: "Copper Solid", mode: "burn", color: [160, 106, 96]},
        {index: 7, key: "copperPipe", label: "Copper Pipe", mode: "texture", family: "tube",
            seed: 7, colors: [[92, 46, 28], [176, 104, 70], [244, 190, 150]], bands: 3},
        {index: 8, key: "copperRough", label: "Copper Rough", mode: "texture", family: "rough",
            seed: 8, colors: [[84, 44, 28], [170, 98, 62], [226, 150, 104]], frequency: 5, octaves: 5, contrast: 1.4},
        {index: 9, key: "copperHammered", label: "Copper Hammered", mode: "texture", family: "dimples",
            seed: 9, colors: [[96, 52, 34], [184, 108, 72], [240, 170, 126]], cells: 9},
        {index: 10, key: "copperSheet", label: "Copper Sheet", mode: "texture", family: "brushed",
            seed: 10, colors: [[120, 70, 48], [188, 112, 76], [226, 150, 112]], frequency: 3},
        {index: 11, key: "brass", label: "Brass", mode: "texture", family: "brushed",
            seed: 11, colors: [[128, 100, 40], [196, 164, 72], [236, 212, 128]], frequency: 4},
        {index: 12, key: "brassDark", label: "Brass Dark", mode: "texture", family: "brushed",
            seed: 12, colors: [[62, 46, 20], [124, 96, 38], [178, 146, 70]], frequency: 5},
        {index: 13, key: "gold", label: "Gold Solid", mode: "burn", color: [255, 215, 0]},
        {index: 14, key: "goldShiny", label: "Gold Shiny", mode: "texture", family: "tube",
            seed: 14, colors: [[150, 108, 20], [236, 190, 52], [255, 244, 176]], bands: 4},
        {index: 15, key: "goldGlitter", label: "Gold Glitter", mode: "texture", family: "speckle",
            seed: 15, colors: [[170, 126, 24], [226, 178, 46], [255, 250, 200]], density: 0.12},
        {index: 16, key: "goldFoil", label: "Gold Foil", mode: "texture", family: "crinkle",
            seed: 16, colors: [[142, 100, 18], [230, 182, 48], [255, 240, 160]]},
        {index: 17, key: "rust1", label: "Rust 1", mode: "texture", family: "rough",
            seed: 17, colors: [[74, 36, 18], [158, 76, 32], [214, 130, 60]], frequency: 4, octaves: 5, contrast: 1.6},
        {index: 18, key: "rust2", label: "Rust 2", mode: "texture", family: "rough",
            seed: 18, colors: [[52, 30, 20], [122, 66, 34], [176, 112, 66]], frequency: 6, octaves: 5, contrast: 2.0},
        {index: 19, key: "rust3", label: "Rust 3", mode: "texture", family: "streaks", turn: true,
            seed: 19, colors: [[66, 34, 18], [150, 74, 30], [200, 122, 58]], frequency: 8},
        {index: 20, key: "diamondPlate1", label: "Diamond Plate", mode: "texture", family: "plate",
            seed: 20, colors: [[88, 90, 94], [154, 156, 160], [226, 228, 232]], rust: 0},
        {index: 21, key: "diamondPlate2", label: "Diamond Plate Rusted", mode: "texture", family: "plate",
            seed: 21, colors: [[88, 90, 94], [154, 156, 160], [226, 228, 232]], rust: 1},
        {index: 22, key: "cement", label: "Cement", mode: "texture", family: "rough",
            seed: 22, colors: [[120, 120, 116], [164, 164, 158], [200, 200, 194]], frequency: 8, octaves: 4, contrast: 0.9},
        {index: 23, key: "concrete", label: "Concrete", mode: "texture", family: "speckle",
            seed: 23, colors: [[92, 92, 88], [132, 132, 128], [196, 196, 190]], density: 0.06, rough: 1},
        {index: 24, key: "stipple", label: "Stippled", mode: "texture", family: "speckle",
            seed: 24, colors: [[70, 70, 70], [176, 176, 176], [236, 236, 236]], density: 0.22},
        {index: 25, key: "hammered", label: "Hammered", mode: "texture", family: "dimples",
            seed: 25, colors: [[104, 108, 114], [170, 174, 180], [232, 236, 242]], cells: 8},
        {index: 26, key: "mottled", label: "Mottled", mode: "texture", family: "rough",
            seed: 26, colors: [[96, 104, 100], [160, 168, 160], [220, 224, 214]], frequency: 3, octaves: 3, contrast: 1.2},
        {index: 27, key: "galvanized", label: "Galvanized", mode: "texture", family: "spangle",
            seed: 27, colors: [[128, 136, 144], [186, 194, 202], [236, 242, 248]], cells: 6},
        {index: 28, key: "glass1", label: "Glass 1", mode: "texture", family: "glass",
            seed: 28, colors: [[150, 200, 226], [214, 238, 250], [255, 255, 255]], bands: 2, alpha: 190},
        {index: 29, key: "glass2", label: "Glass 2", mode: "texture", family: "glass",
            seed: 29, colors: [[132, 196, 160], [200, 236, 214], [248, 255, 250]], bands: 3, alpha: 170},
        {index: 30, key: "rock1", label: "Rock 1", mode: "texture", family: "granite",
            seed: 30, colors: [[138, 138, 140], [38, 38, 42], [226, 226, 224]]},
        {index: 31, key: "rock2", label: "Rock 2", mode: "texture", family: "granite",
            seed: 31, colors: [[178, 124, 116], [78, 44, 44], [238, 214, 202]]},
        {index: 32, key: "rock3", label: "Rock 3", mode: "texture", family: "granite",
            seed: 32, colors: [[88, 100, 118], [26, 32, 44], [180, 196, 214]]},
        {index: 33, key: "rock4", label: "Rock 4", mode: "texture", family: "cracked",
            seed: 33, colors: [[126, 128, 130], [58, 60, 64], [186, 188, 190]]},
        {index: 34, key: "rock5", label: "Rock 5", mode: "texture", family: "cracked",
            seed: 34, colors: [[140, 118, 92], [64, 50, 36], [200, 178, 146]]},
        {index: 35, key: "rock6", label: "Rock 6", mode: "texture", family: "cracked",
            seed: 35, colors: [[96, 112, 100], [40, 52, 44], [158, 176, 160]]},
        {index: 36, key: "marble1", label: "Marble 1", mode: "texture", family: "marble",
            seed: 36, colors: [[236, 236, 232], [190, 194, 202], [96, 100, 110]]},
        {index: 37, key: "marble2", label: "Marble 2", mode: "texture", family: "marble",
            seed: 37, colors: [[40, 86, 62], [22, 56, 40], [226, 240, 230]]},
        {index: 38, key: "woodLight", label: "Wood Light", mode: "texture", family: "wood",
            seed: 38, colors: [[214, 168, 104], [168, 116, 62]], rings: 7},
        {index: 39, key: "woodDark", label: "Wood Dark", mode: "texture", family: "wood",
            seed: 39, colors: [[122, 74, 40], [66, 36, 18]], rings: 9},
        {index: 40, key: "leopard", label: "Leopard", mode: "texture", family: "rosettes",
            seed: 40, colors: [[218, 164, 82], [34, 22, 12], [150, 98, 38]], cells: 7},
        {index: 41, key: "tiger", label: "Tiger", mode: "texture", family: "stripes", turn: true,
            seed: 41, colors: [[226, 128, 36], [24, 16, 10]], count: 7, edge: 0.45},
        {index: 42, key: "zebra", label: "Zebra", mode: "texture", family: "stripes", turn: true,
            seed: 42, colors: [[244, 244, 244], [18, 18, 18]], count: 6, edge: 0},
        {index: 43, key: "snake1", label: "Snake 1", mode: "texture", family: "scales",
            seed: 43, colors: [[76, 128, 50], [22, 44, 18], [150, 190, 90]], rows: 12},
        {index: 44, key: "snake2", label: "Snake 2", mode: "texture", family: "scales",
            seed: 44, colors: [[150, 112, 66], [52, 34, 18], [214, 176, 112]], rows: 10, diamonds: 1},
        {index: 45, key: "snake3", label: "Snake 3", mode: "texture", family: "scales",
            seed: 45, colors: [[104, 108, 112], [20, 22, 26], [190, 194, 198]], rows: 14},
        {index: 46, key: "snake4", label: "Snake 4", mode: "texture", family: "scales",
            seed: 46, colors: [[196, 54, 38], [20, 16, 14], [240, 204, 70]], rows: 10, diamonds: 1},
        {index: 47, key: "turtle", label: "Turtle", mode: "texture", family: "plates",
            seed: 47, colors: [[142, 130, 62], [38, 40, 20], [196, 182, 98]], cells: 6},
        {index: 48, key: "tortoiseShell", label: "Tortoise Shell", mode: "texture", family: "blotches",
            seed: 48, colors: [[226, 162, 58], [40, 22, 10], [150, 82, 24]]},
        {index: 49, key: "splatter", label: "Splatter", mode: "texture", family: "splatter",
            seed: 49, colors: [[128, 4, 6], [190, 20, 18]]},
        {index: 50, key: "candyCane", label: "Candy Cane", mode: "texture", family: "candy", turn: true,
            seed: 50, colors: [[210, 24, 36], [250, 248, 244]], count: 8},
        {index: 51, key: "peppermint", label: "Peppermint", mode: "texture", family: "pinwheel", turn: true,
            seed: 51, colors: [[210, 24, 36], [250, 248, 244]], wedges: 6},
        {index: 52, key: "check", label: "Check", mode: "texture", family: "check",
            seed: 52, colors: [[32, 32, 34], [232, 232, 228]], count: 8},
        {index: 53, key: "clipboard", label: "Apply Clipboard Image", mode: "clipboard"}
    ];

    // The index of the plugin's Normal, Subtle, Dark, Chrome, Light, Bright
    // (the relief blends), Copper Solid and Gold Solid entries have no texture
    // image to rotate or zoom.
    static UNTEXTURED = [0, 1, 2, 3, 4, 5, 6, 13];

    // "Add color" is available for these entries (plugin rule on AddColor).
    static ADD_COLOR = [0, 1, 2, 3, 4, 5, 20, 22, 42];

    // Entries that enable the Hue adjustment slider (rule on ColorAdjust) and
    // the Saturation slider (rule on SatAdjust, which also lists Copper Solid
    // and Gold Solid). Both rules also enable on Add color.
    static HUE_ENTRIES = CreativeTextPreset.ENTRIES
        .filter(entry => entry.index >= 7 && entry.index !== 13 && entry.index !== 42)
        .map(entry => entry.index);
    static SATURATION_ENTRIES = [6, 13, ...CreativeTextPreset.HUE_ENTRIES];

    static byKey(key) {
        return CreativeTextPreset.ENTRIES.find(entry => entry.key === key) || CreativeTextPreset.ENTRIES[0];
    }

    static byIndex(index) {
        return CreativeTextPreset.ENTRIES[index];
    }

    // [value, label] pairs for the dialog's list.
    static choices() {
        return CreativeTextPreset.ENTRIES.map(entry => [entry.key, entry.label]);
    }

    // {key: "variation", value: key} pairs for the dialog's read-only rules.
    static pairs(indices) {
        return indices.map(index => ({key: "variation", value: CreativeTextPreset.ENTRIES[index].key}));
    }

    static texturedIndices() {
        return CreativeTextPreset.ENTRIES
            .filter(entry => !CreativeTextPreset.UNTEXTURED.includes(entry.index))
            .map(entry => entry.index);
    }
}
