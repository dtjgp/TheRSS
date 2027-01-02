# Icon v7: the letter r

- Status: used by the unified interface, the test package and the next default package (decision C6 of the [M4 contract](../../audits/2026-12-27-unified-ui/M4_CONTRACT.md)). The installed application is not changed.
- Source: [`assets/brand/therss-icon-r.svg`](../../../assets/brand/therss-icon-r.svg). It is the only source. Do not edit `build/icon.png` by hand.
- Export: `npm run icon:export` writes `build/icon.png` and [`export.json`](export.json) with both checksums. The same source gives the same bytes.
- Size: the body is 824 of 1024 px, with 100 px of space at each side, as in the applications of macOS. Only the canvas differs from the source.
- Check: `npm run check:packages` compares the 1024 px picture of `icon.icns` in both packages with `build/icon.png`, pixel by pixel.
- The look in the Dock, in Finder and in the window still needs a person (P7).

The drawings of the earlier versions stay in the folders beside this one and in `assets/brand/`.
