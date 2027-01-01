# Unified interface specification

- Status: implemented. It is the only interface of the source of version 0.7.0, which is not published ([ADR 0014](decisions/0014-single-web-interface.md)). Sections 11 to 14 contain the rules that M2, M3, M4 and M5 added.
- Baseline: `TheRSS-Unified-Demo.html`, SHA-256 `9c5765eb91d2eb7f00ede0eea6ffeeb0195fd6bfdd881e71f1ce088df0ac3df9`, and `therss-icon-r.svg`, SHA-256 `ce6653e82fa60d4a0fb163413d68bcf10a52c0f17ab9db4b7d609fca860f96cb`.
- Method: values were read from the Demo's final CSS and measured offline in Chromium at window widths 1360, 1041, 1040, 861, 860, 820, 561, 560 and 547. "Decision" marks a value or rule that differs from the Demo or that the Demo does not define; section 10 lists all of them.

Sizes are CSS pixels at 100% zoom. An implementation passes when the computed value equals the listed value; layout measurements allow 1 px for rounding.

## 1. Principles

- The interface is flat. Hierarchy comes from spacing, type size, weight and one thin divider.
- Do not use gradients, glow, sparkle or magic icons, decorative waves, illustrations, frosted glass or background patterns.
- Do not wrap content in superfluous cards. Lists are rows with dividers, and articles sit directly on the reading surface. Only menus, popovers and the snackbar have a shadow; the focused search field also has one.
- Color carries meaning. State is never shown by color alone.
- Show only real data. Do not invent counts, estimates or progress.
- Do not use italics for interface text. Source text may contain emphasis, which the browser can synthesize.

## 2. Color

Define each value once as a CSS variable. Components use variables, never literal colors. `prefers-color-scheme` selects the theme; the manual choice arrives in M4.

| Token          | Light                                                  | Dark                                                  | Use                                                |
| -------------- | ------------------------------------------------------ | ----------------------------------------------------- | -------------------------------------------------- |
| `bg`           | `#f8fafd`                                              | `#131314`                                             | Window, top bar, navigation                        |
| `surface`      | `#ffffff`                                              | `#1e1f20`                                             | List and reading surface                           |
| `field`        | `#e9eef6`                                              | `#282a2c`                                             | Search field                                       |
| `hover`        | `rgba(31, 31, 31, 0.07)`                               | `rgba(227, 227, 227, 0.09)`                           | Pointer hover                                      |
| `sel`          | `#d3e3fd`                                              | `#004a77`                                             | Selected navigation, row, chip                     |
| `on-sel`       | `#041e49`                                              | `#c2e7ff`                                             | Text and icons on `sel`                            |
| `text-1`       | `#1f1f1f`                                              | `#e3e3e3`                                             | Titles, body, navigation items and icon buttons    |
| `text-2`       | `#444746`                                              | `#c4c7c5`                                             | Secondary text, search and menu icons              |
| `text-3`       | `#5f6368`                                              | `#a4a8a6`                                             | Metadata                                           |
| `line`         | `#e1e3e1`                                              | `#37393b`                                             | Dividers                                           |
| `border`       | `#c4c7c5`                                              | `#5c5f5e`                                             | Chip, button and text-area outline                 |
| `accent`       | `#0b57d0`                                              | `#a8c7fa`                                             | Links, active tab, focus, primary button, progress |
| `on-accent`    | `#ffffff`                                              | `#062e6f`                                             | Text on `accent`                                   |
| `star`         | `#e37400`                                              | `#fdd663`                                             | Saved star on `surface`                            |
| `star-on-fill` | `#b06000`                                              | `#fdd663`                                             | Saved star on `hover` or `sel`                     |
| `error`        | `#b3261e`                                              | `#f2b8b5`                                             | Error text                                         |
| `menu`         | `#ffffff`                                              | `#282a2c`                                             | Menu and popover                                   |
| `snack`        | `#303030`                                              | `#e3e3e3`                                             | Snackbar                                           |
| `on-snack`     | `#f2f2f2`                                              | `#1f1f1f`                                             | Snackbar text                                      |
| `snack-action` | `#a8c7fa`                                              | `#0b57d0`                                             | Snackbar action                                    |
| `chart`        | `#1a73e8`                                              | `#8ab4f8`                                             | Statistics bars                                    |
| `shadow`       | `0 1px 3px rgba(0,0,0,.2), 0 4px 12px rgba(0,0,0,.12)` | `0 1px 3px rgba(0,0,0,.5), 0 4px 12px rgba(0,0,0,.4)` | Menu, popover, snackbar, search focus              |

### Contrast

Text needs at least 4.5:1. Icons that carry state and focus indicators need at least 3:1. Automated tests calculate these pairs from the variables, using one method:

1. Composite a translucent color over `surface` in sRGB: `alpha × color + (1 − alpha) × surface` for each channel.
2. Round each composited channel to the nearest 8-bit integer. The hovered row is then `rgb(239, 239, 239)` in light and `rgb(48, 49, 50)` in dark.
3. Calculate the WCAG relative luminance and the ratio from these integers.
4. Compare the **unrounded** ratio with the minimum. The table shows two decimals for reading only.

| Pair                     | Light | Dark  | Minimum |
| ------------------------ | ----- | ----- | ------- |
| `text-1` / `surface`     | 16.48 | 12.86 | 4.5     |
| `text-1` / `bg`          | 15.76 | 14.47 | 4.5     |
| `text-1` / hovered row   | 14.33 | 10.16 | 4.5     |
| `text-2` / `surface`     | 9.39  | 9.69  | 4.5     |
| `text-3` / `surface`     | 6.05  | 6.86  | 4.5     |
| `text-3` / `bg`          | 5.79  | 7.72  | 4.5     |
| `text-3` / `field`       | 5.19  | 5.99  | 4.5     |
| `text-3` / hovered row   | 5.26  | 5.42  | 4.5     |
| `on-sel` / `sel`         | 12.57 | 7.20  | 4.5     |
| `accent` / `surface`     | 6.39  | 9.60  | 4.5     |
| `accent` / hovered row   | 5.55  | 7.58  | 4.5     |
| `on-accent` / `accent`   | 6.39  | 7.50  | 4.5     |
| `error` / `surface`      | 6.54  | 9.67  | 4.5     |
| `on-snack` / `snack`     | 11.79 | 12.84 | 4.5     |
| `snack-action` / `snack` | 7.68  | 4.98  | 4.5     |
| `star` / `surface`       | 3.10  | 11.77 | 3       |
| `star-on-fill` / hovered | 4.04  | 9.30  | 3       |
| `star-on-fill` / `sel`   | 3.58  | 6.67  | 3       |

- All text on `sel` uses `on-sel`. In dark mode, `text-3` on `sel` reaches only 3.89:1.
- `border` on `surface` is 1.70:1 in light and 2.56:1 in dark; `line` is decorative. An outline must therefore never be the only way to recognize a control. Outlined controls need a visible text label or icon that meets the table above.
- `sel` on `surface` is 1.30:1 in light and 1.77:1 in dark. Selection always has a second cue: see sections 6 and 7.
- With `prefers-contrast: more`, use `text-3` for both `border` and `line`.
- With `forced-colors: active`, use system colors and keep outlines on selected and focused items.

## 3. Type

Font stack: `'App UI Sans', 'PingFang SC', system-ui, sans-serif`. The font files, versions and checksums are in the [M1 contract](audits/2026-12-27-unified-ui/M1_CONTRACT.md). Define the stack in one variable. Bundle the font; never load it from a network address. Do not state or imply that Google produced or endorsed TheRSS.

| Element                                  | Size / line height | Weight                          |
| ---------------------------------------- | ------------------ | ------------------------------- |
| Page title (for example the report date) | 22 / 32            | 400                             |
| Reader title                             | 26 / 34            | 400                             |
| Brand text                               | 18                 | 500                             |
| Article body                             | 16 / 1.75          | 400                             |
| Article section heading                  | 18 / 28            | 500                             |
| Row title, full-width list               | 15 / 22            | 500 when unread, 400 when read  |
| Row title, list beside the reader        | 14 / 20            | 500 when unread, 400 when read  |
| Search text                              | 15                 | 400                             |
| Navigation, tabs, buttons, menu items    | 14                 | 400; tabs and buttons 500       |
| Day chips and filter chips               | 14                 | 400; selected day 500           |
| Table text                               | 14 / 22            | 400; header 500                 |
| Row reason                               | 13 / 20            | 400                             |
| Contents links, reader metadata          | 13                 | 400                             |
| List group heading, project heading      | 13                 | 500                             |
| Row metadata                             | 12 / 18            | 400; "直接相关" 500 in `accent` |
| Display formula                          | 18                 | 400; formula font stack         |

Formula font stack: `'STIX Two Math', 'PingFang SC', math, serif`. All of these fonts are part of macOS. An inline formula is 1.0625 times the size of its text.

The smallest text is 12 px. Counts and dates use tabular figures.

## 4. Spacing, radius and elevation

- Spacing steps: 2, 4, 6, 8, 12, 14, 16, 18, 24, 32, 48, 56.
- Horizontal page padding is 24 in lists and 32 in the article.
- Radius: 8 chip, select, text area, snackbar; 12 menu and popover; 16 suggestion list and the top-left corner of the main surface; 18 button and day chip; 20 navigation item; 22 search field; 24 Discover question field; 50% icon button.
- Controls: button height 36, icon button 36 × 36, day chip height 36, filter chip height 32, menu item height 40, suggestion item height 44.
- Icons are 20 × 20; inside chips and notes they are 18 × 18.

## 5. Window frame

| Part            | Rule                                                                                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Top bar         | 64 high on `bg`. The bar is a window drag area; its controls are not.                                                                                                                                                          |
| Window buttons  | First button at x 16, y 26. No page control may overlap the first 80 window points at any zoom.                                                                                                                                |
| Menu button     | x 80.                                                                                                                                                                                                                          |
| Brand           | Logo at x 122, 32 × 32, followed by "TheRSS".                                                                                                                                                                                  |
| Search field    | 44 high, at most 680 wide, radius 22, padding 0 6 0 14, icon gap 10. It starts at the left edge of the main surface when the navigation is expanded. Focus changes its background to `surface` and adds `shadow`.              |
| Settings        | Icon button at the right end.                                                                                                                                                                                                  |
| Navigation      | 248 wide, padding 4 12 12. Items: height 40, radius 20, padding 0 14, icon gap 14, `text-1`; the count is 12 px and aligned right. The current item uses `sel`, `on-sel`, weight 500, a filled icon and `aria-current="page"`. |
| Project heading | Padding 18 0 4 14.                                                                                                                                                                                                             |
| Collapsed rail  | 72 wide with 48 × 40 icon buttons. Each has a tooltip and an accessible name.                                                                                                                                                  |
| Main surface    | Fills the remaining window on `surface`; only the top-left corner is rounded, radius 16.                                                                                                                                       |

The coordinates of the menu button, brand and search field apply at 100% zoom, above 1040 CSS pixels, with the navigation expanded. In the other states:

- **Navigation collapsed by the user, above 1040:** the top bar does not move. The menu button, brand and search field keep their positions, so the search field no longer aligns with the main surface.
- **At 1040 and below:** the menu button is hidden. The brand starts at x 80, and the search field follows it after a gap of 16. It does not align with the main surface.
- **At other zoom levels:** positions scale with the page, except the 80 window points reserved for the window buttons.

## 6. Lists

| Part              | Rule                                                                                                                                                                                                                                                                                                     |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Page header       | Padding 18 24 0; title, then day chips; summary line in `text-3`, 13 px.                                                                                                                                                                                                                                 |
| Day chip          | Height 36, radius 18, padding 0 12, gap 2. Selected: `sel`, `on-sel`, weight 500, `aria-pressed` or `aria-current`. At most five days. The title and the days share one line at every width: days that do not fit are left out, the selected day stays, and the "更多日期" menu then lists every date.   |
| Filter chip       | Height 32, radius 8, padding 0 12, 1 px `border`, icon gap 6; 8 between chips and 12 above and below the group. Selected: `sel` background, transparent border, check icon, `aria-pressed`. Beside the reader: padding 0 9, 6 between chips, one scrollable line, no icon, and weight 500 when selected. |
| Group heading     | Padding 18 24 6.                                                                                                                                                                                                                                                                                         |
| Notice            | Padding 10 24, 13 px, near the content it describes.                                                                                                                                                                                                                                                     |
| Row               | Padding 12 24, column gap 16, row gap 2, 1 px `line` above except directly below a group heading. Title, one reason, then metadata. Clicking anywhere on the row opens the paper; the title is the button, and row actions are separate buttons.                                                         |
| Row beside reader | Padding 12 16 12 24. Reason and row actions are hidden.                                                                                                                                                                                                                                                  |

Row states:

| State    | Visual                                       | Second cue                                                       |
| -------- | -------------------------------------------- | ---------------------------------------------------------------- |
| Unread   | Title weight 500                             | "未读" in the accessible name                                    |
| Read     | Title weight 400                             | "已读" in the accessible name                                    |
| Hover    | `hover` background; secondary actions appear | Actions also appear on keyboard focus within the row             |
| Selected | `sel` background; all text `on-sel`          | `aria-current="true"`; 3 px `accent` bar at the left inside edge |
| Focused  | Focus outline around the title button        | The outline itself                                               |
| Saved    | Filled star                                  | Pressed state and accessible name; the unsaved star is outlined  |

The area of the row actions never opens the paper, also when an action is disabled.

A list never reorders or removes the open paper because its read state changed. It is removed when the user closes the paper or changes the filter; section 9 defines where focus goes.

While read state is loading or cannot be read, disable the unread filter and hide unread counts, including the navigation count. Never show an unconfirmed count as 0.

## 7. Reader

- The list is fixed at 348 wide. This width includes the 1 px `line` on its right (`box-sizing: border-box`). The reader uses the remaining width.
- Reader width is window width − navigation width − 348. Reference values with the navigation shown: 764 at window 1360 and 445 at 1041. With the rail: 620 at 1040 and 441 at 861. At 860 and below the reader fills the main surface: 788 at 860 and 748 at 820.
- The article is centered, at most 760 wide, padding 8 32 48. Text is therefore at most 696 wide.
- Toolbar: padding 10 16 0, gap 2. Left: close, previous, next. Right: paper actions, focus reading, more.
- Metadata: 13 px, gap 4 14, below the title.
- Tabs: 阅读, 关联, 摘记, 分析. Height 44, padding 0 14, weight 500, 1 px `line` below, margin 18 0 22. The selected tab uses `accent` text and a 3 px underline, inset 12 at each side with radius 3 3 0 0, plus `aria-selected`.
- Notes: a save that lasts longer than one second shows “正在保存，完成前请不要关闭窗口。” 4 px below the row of buttons, aligned right. When the window ends there, it stands 4 px above the row, 18 px from the right edge, on the lower line of the text field. No button moves.
- Contents links: 13 px, gap 4 18, margin-bottom 24. Show them only when there are at least two sections.
- Section headings: margin 32 0 8. Paragraphs: margin-bottom 12. List items: margin 4 0.
- Tables: cell padding 9 12 9 0, 1 px `line` between rows, no outer frame. A wide table scrolls inside its own area; the page never scrolls sideways.
- Formulas: `$…$` and `\(…\)` are inline; `$$…$$` and `\[…\]` are display formulas. A display formula is centered, with margin-bottom 12; one that is too wide scrolls inside its own area. Formulas use the text color; color and font-size commands have no effect.
- What is not clearly a formula stays as written, with all its signs:
  - Code wins over formulas, in a line and between lines.
  - `$…$` is text when the first sign belongs to an amount (`$5/month`, `US$5`), or when the second sign belongs to what follows it: an amount, a name (`$HOME/$USER`) or the next formula (`$5/h+$x$` and `$5×$n$`, where only `x` and `n` are formulas). Chinese text between the signs needs an operator to be a formula.
  - `\[…\]`, on one line or more, is text when it has only reference numbers (`\[12\]`), a footnote or words (`\[sic\]`, `\[and/or\]`). The names of functions and quantities are not words: `\[KL(p,q)\]` and `\[AB/CD\]` are formulas.
  - A display formula without an end stops before an empty line, code, a heading or another display formula.
- A formula that is not typeset is shown exactly as it is written, with its signs, in the monospace font. Nothing in it is read as emphasis, code, a link or another formula, and the text continues after its last sign. There is one rule for all reasons:
  - It has a mistake or is too long.
  - It has a `%` without a backslash. TeX would hide what follows it.
  - It uses a refused command (definitions, links, images, HTML attributes).
  - It uses an environment that is not on the reviewed list (`ENVIRONMENTS` in `typesetFormula.ts`; for example `alignat` and `alignedat`).
- Text after the end of a display formula, on the same line, is a paragraph. It never starts a quote, a list, a heading or a code block, so its `>` or `-` stays visible.
- Copied text contains the TeX source of the selected formulas; a formula that is not typeset is copied as it is shown.
- The contents show the TeX source of formulas in headings. The summary and the text of a paper share one limit for the number and the size of formulas; formulas after that limit are shown as they are written, in the font of the text.
- Provenance ("出处") is at the end of the article and collapsed by default.
- Focus reading hides the navigation and list. The article keeps its maximum width and remains centered, and the main surface has no rounded corner.

## 8. Narrow windows

The window minimum is 820 × 600. Breakpoints use CSS width, so zoom can reach the smallest layout: at 150% zoom an 820-point window is 547 CSS pixels wide.

| CSS width | Change                                                                                                                                                                                                                                      |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ≤ 1040    | Navigation becomes the 72 rail. The menu button is hidden. Projects become one folder button.                                                                                                                                               |
| ≤ 860     | Opening a paper hides the list; closing it shows the list again at the same position. The shortcut hint in the search field is hidden.                                                                                                      |
| ≤ 560     | Brand text is hidden. The rail is 52. Page header padding is 16 at both sides; row padding is 16 left and 12 right. Article padding is 8 18 40. Reader toolbar padding is 8 6 0, buttons 32 wide. Secondary row actions move to the reader. |

No width may cause horizontal page scrolling.

## 9. Interaction

- **Focus:** `outline: 2px solid accent; outline-offset: 2px`, shown for `:focus-visible`. Text areas use offset −1. The search and Discover question fields show focus on their container.
- **Escape:** closes one layer at a time: dialog, menu or search list, note edit, focus reading, then the reader or record page. Closing the reader returns focus to the row of the open paper without scrolling the list. If that row has left the list, for example a paper that is now read under the unread filter, focus moves to the row that followed it, then to the row before it, then to the unread filter button. Scroll only when the newly focused row is outside the visible area.
- **Tabs:** Left and Right move between tabs. Menus use Up, Down, Home, End, Enter and Escape.
- **Input methods:** a key event during composition never submits, closes or navigates.
- **Buttons:** height 36, padding 0 18, radius 18, 1 px `border`, `accent` text. Primary uses `accent` and `on-accent`. Disabled opacity is 0.4, icons 0.38; an unavailable feature also has an explanation in text.
- **Menus:** 220 to 320 wide, at most 380 high, padding 8 0. A menu ends 4 px or more above the end of the window and scrolls inside itself; opening it never moves the page.
- **Snackbar:** 24 from the left and bottom, minimum height 48. It closes after 5 seconds, but not while it has pointer hover or keyboard focus. Errors that need action stay near the related content instead.
- **Progress:** a 3 px `accent` bar on `field`, together with text that states the real stage or count. When only the start and the end are known, a part of the bar moves; with reduced motion the bar is still and complete, so that it does not look like a measured part.
- **Empty state:** padding 56 24, heading 18 at weight 400, one explanation and at most one primary action. Loading, empty, partial and failed states have different text.
- **Motion:** at most 200 ms, for opacity and background only. With `prefers-reduced-motion: reduce`, stop all movement, including indeterminate progress; text continues to show the state.
- **Icons:** Material Symbols Outlined, weight 400. The filled variant marks a selected navigation item or an active toggle. Ship only the SVG files that are used, in `currentColor`. The product logo is the letter r and is never replaced by a functional icon.

## 10. Differences from the Demo

| Subject                           | Demo                                                  | This specification                                                                          |
| --------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Navigation width                  | An early rule says 220; a later rule sets 248         | 248, the rendered value                                                                     |
| Fonts                             | Loads Google Fonts from the network                   | Bundled `App UI Sans`, no network                                                           |
| Saved star, light theme           | One color: 2.70:1 on hover and 2.39:1 on selection    | Adds `star-on-fill` for those two backgrounds                                               |
| Selected row                      | Background only                                       | Adds the 3 px bar and `aria-current`                                                        |
| Selected filter beside the reader | Background only                                       | Adds weight 500                                                                             |
| Reduced motion                    | Slows an animation to 4 seconds                       | Stops it                                                                                    |
| Snackbar                          | Always closes after 5 seconds                         | Stays while hovered or focused                                                              |
| Unread filter                     | Opening a paper marks it read, which empties the list | The open paper stays until it is closed or the filter changes; focus then follows section 9 |
| Source groups                     | Seven                                                 | The existing five shared groups                                                             |
| Library types                     | All, papers, code and models                          | Adds articles                                                                               |

## 11. Rules added in M2

The [M2 contract](audits/2026-12-27-unified-ui/M2_CONTRACT.md) defines the behavior, the texts and the tests. This section keeps the rules that later milestones must also follow.

### Parts

| Part              | Rule                                                                                                                                                                                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Search list       | Radius 16, top 50, at most `min(420px, 100vh − 88px)` high. The scopes are chips at the top. Rows are at least 44 high with padding 9 16. The selected row has the `hover` background and a 3 px `accent` bar. A divider separates the last row, which starts a Discover search. |
| Discover question | At most 860 wide, radius 24, padding 14 16 10 20, text 16 / 24. The field grows to `min(144px, 25vh)` and then scrolls inside itself.                                                                                                                                            |
| Discover results  | The line that names the question of the results is outside the scrolling list, so it stays visible. Filter selects are 32 high.                                                                                                                                                  |
| Weekly header     | The covered dates are the title. The buttons "上一期" and "下一期" replace the day chips.                                                                                                                                                                                        |
| Relation graph    | Radius 12, 1 px `line`, ratio 700:330, text 13 and 11, at most four cards at each side, zoom from 60% to 160%. The list below it is the accessible version. It also contains the relations that the graph leaves out, and it states its own limit.                               |
| Note field        | At least 88 high, padding 12 14, radius 8.                                                                                                                                                                                                                                       |
| Dialog            | At most 760 wide, radius 16, 24 from the window edges, backdrop `rgba(0,0,0,.32)`. The title is 18 at weight 400. Only the content scrolls; the actions stay visible at the bottom.                                                                                              |
| Trial notice      | One line below the top bar, only in the isolated trial. It says that all data is simulated.                                                                                                                                                                                      |

### Behavior

- **Pages:** 今日, 周报 and 发现 stay loaded after they are opened, and keep their text, filters and positions. A hidden page does not react to keys or commands.
- **Return:** two jumps offer a return: from a weekly paper to its daily edition ("返回周报"), and to a local record ("返回"). There is only one return target, without a history. It restores the page, paper, tab, position and focus. Choosing another page in the navigation removes it.
- **Late replies:** a reply never moves the focus after the user moved it. A reply for an earlier question, paper or edition does not change the current one.
- **One press, one action:** a press acts only on the button on which it started. If that button disappears or changes, the press does nothing.
- **Undo:** in a text field, ⌘Z changes only the text of that field. Elsewhere it runs the single last undo action once.
- **Owner of results:** when the question differs from the last search, the page says "尚未检索" and names the question of the visible results.
- **Partial results:** a failed or canceled source never hides the results of the other sources. The page names the unfinished sources and offers a retry of only these sources, if a retry is possible.
- **Cost and data:** a control that can cost money or send data says so before the user starts it. Opening a tab or using a menu command never starts an analysis.
- **Writing to the wiki:** the order is preview, button, system dialog, then receipt. The dialog cannot close during the write. Only a receipt for this preview is a success; without one, the text says that the result is unknown.
- **Formulas:** the rules of section 7 also apply to notes, summaries and analyses. Titles, input fields, plain text, search plans and errors show the source text.
- **Unavailable functions:** a disabled entry says why in text. It does not disappear.

## 12. Rules added in M3

The [M3 contract](audits/2026-12-27-unified-ui/M3_CONTRACT.md) defines the behavior, the texts and the tests. This section keeps the rules that later milestones must also follow. The numbers in brackets are sections of that contract.

### Parts

| Part            | Rule                                                                                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Library page    | Tabs 待读, 收藏, 已分析 and 已忽略. The type and wiki filters apply to all tabs. A project page has the same list without tabs. (4.1, 5)                                    |
| Row actions     | Star and clock. "不感兴趣" appears on hover or focus, and its space is always kept. A dismissed row has only "恢复". At 560 px or less only the star or "恢复" stays. (4.1) |
| Long lists      | 50 rows for each page, with the button "再显示 50 条" and "已显示 n / m". The total comes from the main process; without it there is no number. (4.2)                       |
| Reader toolbar  | The order is star, clock, project, open the original, focus reading, more. (4.5)                                                                                            |
| Project list    | In the navigation, sorted by name, without counts. A new name is typed in place: Enter saves, Escape cancels. (5)                                                           |
| Words of a save | "正在保存…" has its own line below the button, or above it when there is no space below. The button does not move. (6.1)                                                    |

### State and writes

- **One state:** a mark, project or count of a work has one source, `LibraryStore`. A change on one page shows on all pages. (3.1)
- **Unknown state:** its controls are off. Never show unknown as "not saved", and never show a failure as an empty list. (3.1, 4.4)
- **Failed write:** show the last confirmed value and "没有保存。请重试。", and keep the text of the user. (3.2)
- **Lost answer:** find out what was stored before saying anything. Never repeat a write under a new number. (3.2, 6.4)
- **Order of messages:** it follows the presses, not the answers. An answer to an earlier press does not replace a later message. A repeated request that changed nothing has none. (3.1)
- **Undo:** only the last stored change has it. When its own message has gone, the page names what was undone. A failure that appears while an undo waits always stays. (3.1, 9.6)
- **Replacing stored content without an undo:** ask first. (6.4)
- **Stored notes and drafts:** a conflict never deletes the text of the user. A note belongs to the work, not to a version. (6.1)

### Controls that are off

- **For a short time:** while a saved item is updated or its record is read again, a press does nothing and is not kept for later. The control keeps the focus, and looks off only after 0.25 seconds, also with reduced motion. An open menu or field for the same work stays open, with its text. (4.5, 6.4)
- **For another reason,** for example a dismissed work or a failed reading: the control looks off at once. When both apply, this rule wins. (2.3, 4.5)
- **Dismissed works:** they can be opened, read and annotated. Star, clock and project are off and say "先恢复，再更改". (2.3)

### Lists and reading

- **A row that no longer fits its list** leaves at once, except the open one, which stays until the reader closes or changes. After a failure or an undo it returns to its place. (3.3)
- **Dismissing in a list** closes the reader of that work. The focus goes to the next row, the row before it, then the title. (2.1)
- **Reading a list again** keeps the first visible row, the open paper and the focus. (4.2)
- **Automatic read mark:** only content that is shown on the tab "阅读" sets it, once for each opening. (8)
- **Versions:** the page names the version that it shows, and an analysis names the version that it used. (4.5, 6.3)
- **Search:** a work appears once, in its first group, with all places where it was found. While the daily index is incomplete, the page does not say "没有匹配的记录". (8)

### Cost and network

- **Before an analysis is sent,** its content is compared with the page. When it changed, nothing is sent, and the user must press again. (6.3)
- **Information from arXiv** is read only after a press, for one number, once. It never starts an analysis. (6.3)

## 13. Rules added in M4

The [M4 contract](audits/2026-12-27-unified-ui/M4_CONTRACT.md) defines the behavior, the texts and the tests. This section keeps the rules that later milestones must also follow. The numbers in brackets are sections of that contract.

### Parts

| Part         | Rule                                                                                                                                                                                                                                                                         |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings     | Five tabs: 信息源, 阅读资料, 分析, 连接 and 外观, in the same window. Content is at most 860 wide. The title, the row of tabs and the content start at the same left edge, 24 from the main surface, at every width. The ring of the focus is inside a tab. (1)              |
| Setting row  | Name 14/500, explanation 13 in `text-2`, the control at the right, padding 16 0 and 1 px `line`. The state of a save is below its own row. A text field is 40 high, radius 8, at most 560 wide. A problem uses the error color below its own item.                           |
| Select       | The arrow is the icon `keyboard_arrow_down`, not the one of the system, and keeps its distance from the border.                                                                                                                                                              |
| Opener       | A name with `chevron_right` before it opens its content below. It has `aria-expanded`. Rows of sources and "高级：子文件夹" use it.                                                                                                                                          |
| Switch       | One shared component. It saves at once. While it is saved it keeps the focus and a press does nothing.                                                                                                                                                                       |
| Sources      | The 22 sources in five groups with the state of the last search or refresh, and three filters: text, group, and "只看失败或部分失败". A switch changes only the default selection of new searches, and at least one source stays on. Opening a row reads only this computer. |
| Statistics   | 7, 30 or 90 local calendar days, 7 at each visit. The three numbers are searches, returned records and analyses. The old Today counts are separate and are never added to them. The chart can be read day by day with the keyboard, and a table has the same values. (2)     |
| Help         | A dialog with six parts, titles 14/500, keys in a column of 56 and tool names in a column of 176. Commands use monospace 13 on `field` with radius 8. The content can have the focus and scrolls with the keys. (8)                                                          |
| Appearance   | Theme: follow the system, light or dark. Zoom: 80% to 150% in steps of 10%, in the menu "显示". The menu item is off at each end. Both stay after a restart. (7)                                                                                                             |
| Product icon | The only source is `assets/brand/therss-icon-r.svg`. `npm run icon:export` writes `build/icon.png`. The body is 824 of 1024 px, with 100 px of space at each side.                                                                                                           |

### State and writes of settings

- **Three results of a save:** saved, not saved, and unknown. "没有保存" appears only when it is certain. After a lost answer the page reads the stored value again and shows that. (通用写入规则)
- **Failed reading of a setting:** its controls are off, and the page offers "重新读取". It never shows a default as if it were stored.
- **Drafts:** the text of a setting stays when the user leaves the tab or the page. A value that is typed back to the stored one is no longer a change.
- **The key of the model service** is only in its password box. The page shows "已保存" or "未设置", never the key, and has no "显示密钥". A press sends it once and empties the box. (9)
- **Names:** a source has one name and a group has one name on every page (`copy/sourceNames.ts`).
- **A wiki that is not chosen** is "还没有选择知识库", which is different from one that cannot be read.
- **Dates and times:** dates follow the language of the interface (section 14). The time zone and the clock of 12 or 24 hours follow the system. (7)

### A changed setting on the other pages

These rules come from the joint review of M3 and M4. A normal answer, a later confirmation after a lost answer, turning a setting off and turning it on again all use the same place in the code (`reportsOf` and `followReports` in `app/services.ts`, `connections/wikiFolder.ts`, `app/readerSource.ts`).

- **Another source of the reports:** the library, the projects, the search and the open paper are read again. The editions of 日报 disappear only when it is certain that the reports or 日报 are off. When a setting or a folder cannot be read for the moment, the last content stays with the reason.
- **After a lost answer** the pages follow only when the folder that is read again is the one that the user saw at the press, and no replaced folder waits for a confirmation. The text "不能确认是否已保存" stays, and nothing is sent again.
- **Another wiki:** the state of each paper and the library are read again. The rows of the old wiki disappear at once. The number of pages, the position, the filter and the open paper stay; only a new view or filter of the user resets them. When no old row is left, the list keeps its scroll position, at most to its end.
- **A paper whose report was not read again** stays open with the reason and "重试". Every write that needs the ticket of this report is locked: marks, "加入项目", "恢复", a new note and "另存为新摘记". `isTicketVoid` in `paper/subject.ts` is the only decision. The write never changes to another origin, drafts stay, and a new reading unlocks it. A paper that was opened from a work or an item is not locked.
- **The switch of Obsidian** on the open paper follows each reading of the settings, but a newer answer about the paper itself is stronger.
- **Settings that two tabs share:** when the group is locked, the other tab shows the reason and "重新读取" once.
- **"改用知识库文件夹"** is available only after a successful reading with a folder that the user has chosen.

### Closing with something that is not saved

- The question names only kinds: notes, settings, and a save or an analysis that is still running. It never has a number or the text of the user. The safe answer "返回" is first. (10)
- During the question the page is `inert`: keys, menu commands and context menus do nothing, and nothing is done later. After "返回" the text, the selection and the focus are as before. When the control with the focus is gone, the focus goes to the title of the page.
- A save that ends within two seconds needs no question.
- "更新收藏" counts as running until its own answer arrives, also when the pause for checking it has ended.

### Texts

- In Chinese, every visible text, name, title and placeholder is Chinese, also in the menus and the dialogs of the system. `copy/chinese.test.ts` reads the texts of all components and has the only list of allowed names.

## 14. Rules added in M5

The [M5 contract](audits/2026-12-27-unified-ui/M5_CONTRACT.md) defines the behavior, the texts and the tests. The numbers in brackets are sections of that contract.

### Language

- **Two languages:** "中文" and "English", in 设置 → 外观 after 主题. Each option always has its own name. The default is Chinese and does not follow the system. (1)
- **A change needs no restart.** The pages, the menus, the dialogs of the system and `<html lang>` change together after the save. Unsaved notes, forms, the position in a list and the focus stay. A lost or refused save follows the three results of section 13. (1)
- **One module for each language:** `copy/zh/` is the original and decides the names, and `copy/en/` must have the same ones. No other file contains a visible text. A component reads the text while it renders, and a stored state contains a key and not a sentence. (2, 3)
- **Not translated:** titles, abstracts, reports, notes, project names, source names and model names. A note stores its category with the Chinese mark in both languages. (3)
- **English texts** use sentence case, and a longer label uses a second line and is never cut. Dates are like "Jan 1, 2027". (5)
- **Analyses:** a new analysis is written in the language that is saved when Electron main receives the request. Each language has its own prompt version. Earlier results are not repeated and not marked as out of date. (6)
- **The system keeps its own language** in the buttons of its file panel, the items that it adds to "编辑", the body of "关于" and the types of controls that VoiceOver reads. The help says so.

### Start

- This is the only interface. No variable, argument or preference file opens another one. (13)
- The first frame has the saved language and theme. Another language never appears before it. (7)
- A start that fails before the page exists explains itself in both languages, because the saved language may be unknown. (7)
- A key that cannot be read is "读不到已保存的密钥。请在系统询问时允许，或在设置中重新输入。" for a connection test, an analysis and a search. The stored key stays. (8)
