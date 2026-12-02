# bb-calendar-001: Effects > Render > Calendar

Port of BoltBait's Calendar effect ("Calendar Creator v4.6", `reference/decompiled/Calendar/CalendarEffect/CalendarEffectPlugin.cs`).

## What changed

- `js/src/engine/document/effect/BitmapEffectEngine.js`
  - `EFFECTS.calendarEffect` (icon `bb_calendar_effect.png`): the plugin's controls.
  - `calendar()`: the render path. `calendarMonthNames()` / `calendarDayNames()` hold the fixed en-US names. `compositeOver()` is the byte-exact source-over of the drawing onto the image (same arithmetic `dimensions()` uses inline; `dimensions()` itself is untouched).
- `js/src/interface/panel/header/main/menu/EffectsMenu.js`: `calendarEffect` added to the Render group.
- `assets/lang/en.json`: `calendarEffect.name` = "Calendar".
- `NOTICE.md`: credit line for BoltBait.
- `EffectConfigDialog.js` needed no change: the generic dialog already renders range, select and checkbox controls, and a control without a label.

Production call path: Effects menu > Render > "Calendar" (`menu.effects.calendarEffect`) > `BitmapEffectAction` > `EffectConfigDialog` (live preview) > `BitmapEffectEngine.apply()` > `calendar(source, width, height, values, mask)` > `maskResult()` restores pixels outside the selection > one history entry.

## Controls (plugin property collection)

| Control | Plugin | Here |
|---|---|---|
| Line Width | int 1..100, 2 | same |
| Font Size | int 8..72, 12 | same |
| Month (unlabelled) | list, "January (1)" .. "December (12)", default the current month | same; default `new Date().getMonth()` when the dialog opens |
| Year (unlabelled) | int, today -120 .. +120, default the current year | same |
| Show surrounding days / Short day of week labels / Show horizontal dividers / Show vertical dividers / Week starts with Monday / Show weekends in Red / Days align left | bool; on, off, on, on, off, off, off | same names and defaults |

## Render path as ported

- Fixed fixture inputs: the date is the explicit month and year controls (the clock only supplies the dialog defaults, as in the plugin); month and weekday names are fixed English (the plugin uses the machine's culture); the font is Arial (`Arial, Helvetica, sans-serif` fallback), regular for labels and numbers, bold for the title. Font size is in points: em = pt * 96 / 72 px.
- Layout from the selection bounds (whole image with no selection), integer arithmetic as in the plugin (`Math.trunc` for `(int)` and C# integer division): cell width `(w - 4 lw) / 7`, frame right `x + lw + 7 cell`, title and weekday names centered (title at the bounds' middle, names at the cell middles), row height `int((h - 4 lw - 2 text) / 6)`, frame top `int(text + lw + y)`, header divider `int(2 text + 2 lw + y)`, bottom `int(2 text + 2 lw + y + 6 row)`.
- Frame and header: the four frame lines have square caps, the header divider has flat caps; vertical (6) and horizontal (5) dividers are optional and have flat caps.
- First cell: the Sunday on or before the 1st; with Monday weeks one day later, and a week earlier when that skips the 1st. 42 day numbers: black in the month, black alpha 64 out of it (not drawn without "Show surrounding days"); Saturday and Sunday labels and numbers red when "Show weekends in Red" is on (keeping the alpha).
- Day numbers: right aligned means x = (column + 1) cell - measured text width (no line width offset, as in the plugin); "Days align left" means x = column cell + 5.
- Drawing is on a transparent canvas clipped to the selection bounds and composited over the source; `maskResult()` limits it to the selection shape.

## Probe

`tests/smoke/bb-calendar-001.cjs`, run with `node tools/agent_control/smoke.cjs --probe tests/smoke/bb-calendar-001.cjs --out build/bb-calendar-001/run3`: **PASS** (observed). Artifacts: `build/bb-calendar-001/run3/bb-calendar-001/` (12 screenshots and `console.log` with the dialog dump, geometry and the per-cell measurements). `run1` and `run2` are earlier failing runs (a probe bug in the dialog reader, then a probe tolerance that used advance width for the digit "1"); no production change followed from them.

Levels:
- Real mouse input: Effects > Render menu, entry click, checkboxes, OK / Cancel; `page.fill` on the number inputs; `page.selectOption` on the month list.
- Selection and pixels: set and read through the app API (`page.evaluate`).

Observed (selection x/y 20..779 / 20..539, i.e. (20,20) 760x520):
- Menu: Render lists Calendar, Clouds, Dimensions, Flames, Grid / Checkerboard, HSV Gradients, Julia Fractal, Mandelbrot Fractal, Polygon / Stars; icon `bb_calendar_effect.png` loads.
- Dialog: Line Width 1..100 = 2, Font Size 8..72 = 12, Year 1906..2146 = 2026 (today +-120), month list with 12 entries "January (1)" .. "December (12)" defaulting to index 11 (December, today), seven checkboxes with the plugin's captions and defaults.
- Cancel after changing values: no history entry, original pixels.
- Geometry matches the hand-computed numbers (cell 107, frame left 22 / right 771, frame top 40, header 60, row height 79, bottom 534, vertical dividers x 129,236,343,450,557,664, horizontal dividers y 139,218,297,376,455); line pixels are exact black (0,0,0,255) on the expected columns and rows, and the neighbours are unchanged; the square cap at the frame corner is black one pixel beyond the line start.
- Title "February 2024": ink x 346..453, centre 400 (selection middle 400), width 108 vs 108.5 measured bold text. Weekday names Sunday..Saturday: ink widths within 3 px of the measured width of each name and centred in their column.
- February 2024 (leap, 1st is a Thursday, Sunday weeks): cells 4..32 are solid black (Feb 1..29), cells 0..3 (Jan 28..31) and 33..41 (Mar 1..9) are faint (alpha 64, no solid pixel); each cell's glyph width matches its text ("1" 5 px, two digits 15..17 px) and ends 1..9 px before the cell's right edge. February 2023 (28 days, 1st a Wednesday): cell 3 is solid "1", cell 30 solid "28", cells 31 and 32 faint ("1", "2" of March) - so cell 32 is the "29" only in 2024.
- February 2024 with Monday weeks, short labels, no surrounding days, red weekends, left aligned, no dividers: labels Mon..Sun at the measured short widths, Sat and Sun red (92 and 98 red pixels), Mon..Fri black; cells 0..2 and 32..41 not drawn at all (0 changed pixels); Feb 1 in cell 3, Feb 29 in cell 31; columns 5 and 6 numbers red, others black; every number starts 0..7 px after its column origin + 5; no vertical or horizontal divider pixels; frame and header divider still drawn.
- Odd selection (33,27) 641x433, line width 4, font 10, December 2025: frame rows `frameTop-2..+1`, `bottom-2..+1`, the right frame column and the corner cap at the derived pixels; Dec 1 in cell 1 solid and Dec 31 in cell 31 solid; 0 changed pixels outside the selection (changed inside: 37,896).
- No selection: frame lines at the derived rows over the whole image.
- Every run adds exactly one history entry, and one undo restores the original image (0 changed pixels), checked after each run. Pixels outside the selection: 0 changed in the Feb 2024, Monday and odd-selection runs.

## Left out / limitations

- No GDI+ is available here, so text metrics are inferred, not compared with the original program: the Arial line height is taken as 2355/2048 em from the font's design-unit metrics; `MeasureString`'s padding is modelled as 1/6 em on each side and the glyphs start after the left padding. The probe therefore checks the day numbers' right alignment with a window (ink ends 1..9 px before the cell edge), not an exact pixel. If real GDI+ padding differs, day numbers shift by a pixel or two.
- Text is drawn by the browser's canvas with the machine's Arial (or Helvetica fallback), not GDI+ ClearType/AntiAlias rendering; glyph edges will differ slightly.
- Month and weekday names are English only (the plugin follows the machine culture); the "y" date pattern's comma replacement is moot in en-US.
- The plugin's help text and window title ("BoltBait's Calendar Creator v4.6") are not ported.
- Lines with an odd width at integer coordinates produce half-covered rows (as GDI+); not sampled in the probe.
- Colors are fixed black and red as in the plugin; there is no color control.
- `verify.py --profile smoke` is pending (the supervisor runs it). I ran lint, the webpack build, and `verify.py --profile quick` (PASS).

## What to check

Effects > Render > Calendar (prepared calendar icon).
1. Make a rectangular selection, open Calendar, set Month "February (2)" and Year 2024: a title "February 2024" centred above a 7-column grid with Sunday..Saturday labels, 1 on Thursday and 29 on the last Thursday; the Jan and Mar days are faint grey.
2. Change Year to 2023: 28 is the last in-month number and the following cells are faint March days.
3. Tick "Week starts with Monday", "Short day of week labels", "Show weekends in Red", "Days align left" and untick "Show surrounding days" and the dividers: Mon..Sun short labels, Sat/Sun red, numbers at the left of cells, no divider lines, no faint days.
4. Cancel after changing values: image restored, no new history entry. OK adds one "Calendar" entry; one Undo removes it. Nothing outside the selection changes.
