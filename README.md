# Transwell Tumor Invasion Assay — Cell Counter

A client-side, browser-based image analysis tool for quantifying invaded cells from transwell / Boyden chamber tumor invasion assay images. All processing runs in your browser — **no data leaves your machine**.

![Screenshot](screenshot.png)

## Features

- **Stain-specific detection** — Crystal Violet, DAPI, H&E, or custom grayscale
- **Rolling-ball background subtraction** — Removes uneven membrane illumination
- **Area-gated size filtering** — Separate pores/noise from real cells from clumps
- **Color-coded Size Map** — See exactly what the tool is catching (red = pores, green = cells, blue = clumps)
- **Area distribution histogram** — Log-scale histogram with adjustable gate lines
- **Watershed splitting** — Separates touching cells
- **Multi-image batch analysis** — Upload multiple fields, get per-image and summary statistics
- **CSV export** — Full results with parameters and summary stats
- **Overlay export** — Download annotated images with cell markers

## Usage

1. Open `index.html` in any modern browser (Chrome, Firefox, Safari, Edge)
2. Drag & drop transwell membrane images (or click to browse)
3. Select your stain type (auto-adjusts detection channels)
4. Switch to **Size Map** view to visualize what's being detected
5. Adjust **Min Area** to filter out membrane pores, **Max Area** to filter clumps
6. Review results and export CSV or overlay images

## Image Processing Pipeline

1. Stain-specific channel extraction
2. Rolling-ball background subtraction (configurable radius)
3. Gaussian blur (configurable σ)
4. Intensity thresholding
5. Connected component labeling (4-connected, union-find)
6. Area-gated filtering (min/max pixel area)
7. Optional watershed splitting for touching cells

## Preview Modes

| View | Description |
|------|-------------|
| **Original** | Raw uploaded image |
| **BG Subtracted** | After rolling-ball background removal |
| **Binary** | Thresholded black/white mask |
| **Size Map** | Color-coded objects with pixel area labels |
| **Overlay** | Green-tinted cells with crosshair markers |

## Requirements

- Any modern web browser
- No installation, no dependencies, no server required

## License

MIT
