# Third-party licenses

This folder is shipped with TheRSS as `Contents/Resources/licenses/`. The four license texts are
exact copies; do not reformat them. TheRSS itself is covered by the MIT license of the repository.

This is an engineering record, not legal advice. TheRSS is not made, sponsored or endorsed by Google.

## App UI Sans

`App UI Sans` is a modified version of Google Sans v14.000, used under the SIL Open Font License 1.1.
The font remains under that license.

- Source: [google/fonts, `ofl/googlesans`](https://github.com/google/fonts/tree/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl/googlesans),
  commit `d50d12f162efc7bde4ce60f64b03949c56c9f317`.
- Upstream: [googlefonts/googlesans](https://github.com/googlefonts/googlesans), tag `v14.000`,
  commit `5c8f512c5fb42a7be099b951a7c097f96209c78e`.
- Changes: reduced to 1,188 characters; removed the Google logo glyphs and the 20 ligature rules that
  produced them; fixed the `GRAD` axis at 0; kept weights 400 to 700 and optical sizes 17 to 18;
  renamed the font to `App UI Sans`; converted it from TrueType to WOFF2.
- License: `GoogleSans-OFL.txt`. Trademark notice: `GoogleSans-TRADEMARKS.md`.

## Material Symbols

TheRSS uses individual SVG icons from Material Symbols Outlined under the Apache License 2.0.

- Source: [google/material-design-icons](https://github.com/google/material-design-icons), commit
  `10ecc14790612ca8fd164e3f4ffe9c16fc50d5b7`. That commit has no `NOTICE` file.
- Changes: the path data is used in application components and drawn in the current text color. The
  icon manifest in the TheRSS source repository records the upstream path and checksum of each icon.
- License: `MaterialSymbols-LICENSE.txt`.

## Temml

The unified interface uses Temml 0.14.1 to convert the TeX source of a formula to MathML, under the
MIT License. Copyright (c) 2020 Ron Kok.

- Source: [npm package `temml`, version 0.14.1](https://www.npmjs.com/package/temml/v/0.14.1);
  repository [ronkok/Temml](https://github.com/ronkok/Temml).
- Changes: the library is bundled without changes. The formula rules in the TheRSS style sheet are
  adapted from the Temml style sheet. No Temml font is included; formulas use the `STIX Two Math` font
  of macOS.
- License: `Temml-LICENSE.txt`.

## SHA-256

| File                                      | SHA-256                                                            |
| ----------------------------------------- | ------------------------------------------------------------------ |
| `app-ui-sans-variable.woff2`              | `ac77fc68001d9da64f38e86c45103e9eae44f97fbaebfd8f45ba5df843a8ab43` |
| Original `GoogleSans[GRAD,opsz,wght].ttf` | `d0a87d835a944b8b40d0e82a5651bb59ab97b936a2aeed5946eb57e7b2a3a90a` |
| `GoogleSans-OFL.txt`                      | `2b75ef20f13d83a7514aee452c4782c20cdc9ff2dee17600f44d37a06d4fb958` |
| `GoogleSans-TRADEMARKS.md`                | `215bc8c1ce46d1b81531f33ebb5af201e7a5da76b8f3ae4c705336fd70fc89e1` |
| `MaterialSymbols-LICENSE.txt`             | `58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd` |
| `Temml-LICENSE.txt`                       | `12b4e5592a12baaf50637881f2cb9d66667b26b8d51a73cd8f0d6bcefe176ab6` |

The original TrueType file is not part of the repository or the application.
