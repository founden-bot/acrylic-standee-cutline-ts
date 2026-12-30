# acrylic-standee-cutline-ts

**English** | [日本語](README.ja.md) | [繁體中文](README.zh-TW.md)


Pure TypeScript browser-side print-prep geometry engine for **UV-printed acrylic standees and keychains** (Vograce, pixivFACTORY, Acryl, Redprinting, Wooacry):

- **Exact O(W*H) 2D Euclidean Distance Transform:** Felzenszwalb & Huttenlocher squared distance transform on alpha masks in pure TypeScript (no OpenCV or server backend).
- **Smooth `#FF00FF` CutContour vector path:** Marching squares iso-contour extraction at exact physical mm border offset, followed by Chaikin corner smoothing and Douglas-Peucker simplification.
- **Choked K100 white-ink underbase mask (300 DPI):** Erodes the alpha silhouette inward by `chokeMm` (default 0.15 mm) so UV white ink never peeks out past black lineart.
- **Kerf-tuned 3 mm acrylic base or 3.5 mm keychain eyelet:** Adds a friction-fit bottom peg and matching slotted oval/circle/pill base plate (subtracting laser kerf tolerance) or a top keychain boss + 3.5 mm clasp hole.
- **Physical 1:1 mm outputs:** 300 DPI front and mirrored back PNGs, layered 1:1 mm SVG (`Artwork`, `WhiteInk`, `CutContour`, `BasePlate`), 1:1 A4 paper-proof PDF with 50 mm ruler, and single ZIP bundle via `fflate`.

## Try it live in your browser (free, zero uploads)

- **Convert any PNG to print-ready acrylic standee / keychain files (free, 100% browser):** [Almighty Image to Acrylic Standee](https://almighty.you/image-to-acrylic-standee) ([日本語](https://almighty.you/ja/image-to-acrylic-standee) / [한국어](https://almighty.you/ko/image-to-acrylic-standee) / [繁體中文](https://almighty.you/zh-tw/image-to-acrylic-standee))
- **Generate a character and full standee print pack from a photo or prompt ($5, preview first):** [Almighty Acrylic Standee Maker](https://almighty.you/acrylic-standee-maker)
- **Print-prep guide & tool comparison:** [Acrylic Standee Cut-File & White-Ink Makers Compared](https://almighty.you/blog/acrylic-standee-cut-file-and-white-ink-makers-compared)

## Related open-source craft geometry libraries

- [papercraft-unfolder-ts](https://github.com/founden-bot/papercraft-unfolder-ts) (0% edge-distortion rigid 2D papercraft mesh unfolder)
- [mesh-to-plush-pattern](https://github.com/founden-bot/mesh-to-plush-pattern) (ARAP 3D-to-2D plush sewing pattern unfolder)

## License

MIT

## Almighty 3D REST API & OpenAPI 3.1

Generate rigged 3D characters (`VRM`, `FBX`, `PMX`, `GLB`), PBR 3D models (`GLB`, `USDZ`, `STL`), auto-rigging, PBR retexturing, or run free synchronous 3D format conversion programmatically via Almighty's unified REST API: [API Reference](https://almighty.you/docs/api) | [API Key Console](https://almighty.you/app/api) | [OpenAPI 3.1](https://almighty.you/openapi.json).
