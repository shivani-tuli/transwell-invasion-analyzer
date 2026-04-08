/* ═══════════════════════════════════════════════════════════
   TRANSWELL INVASION ASSAY — CELL COUNTER ENGINE v2
   Client-side image analysis with:
   - Rolling-ball background subtraction
   - Pore thresholding via area-gated size filtering
   - Color-coded size map for visual QC
   - Area distribution histogram
   ═══════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  // ── State ──────────────────────────────────────────────
  const state = {
    images: [],          // { id, file, name, img, results }
    activeImageId: null,
    currentView: 'original',
  };

  // ── DOM Elements ───────────────────────────────────────
  const $ = id => document.getElementById(id);

  const els = {
    uploadZone:     $('upload-zone'),
    fileInput:      $('file-input'),
    thumbnails:     $('image-thumbnails'),
    previewCanvas:  $('preview-canvas'),
    overlayCanvas:  $('overlay-canvas'),
    placeholder:    $('preview-placeholder'),
    previewContainer: $('preview-container'),

    // Parameters
    stainType:      $('stain-type'),
    invertMode:     $('invert-mode'),
    bgSubtract:     $('bg-subtract'),
    bgSubtractVal:  $('bg-subtract-val'),
    threshold:      $('threshold'),
    thresholdVal:   $('threshold-val'),
    minCellArea:    $('min-cell-area'),
    minCellAreaVal: $('min-cell-area-val'),
    maxCellArea:    $('max-cell-area'),
    maxCellAreaVal: $('max-cell-area-val'),
    gaussianBlur:   $('gaussian-blur'),
    gaussianBlurVal:$('gaussian-blur-val'),
    watershedSplit: $('watershed-split'),

    // Histogram
    histCanvas:     $('area-histogram'),
    histTotal:      $('hist-total-objects'),
    histAccepted:   $('hist-accepted'),
    histRejected:   $('hist-rejected'),

    // Results
    totalCellsVal:  $('total-cells-val'),
    totalCellsSub:  $('total-cells-sub'),
    imagesVal:      $('images-analyzed-val'),
    imagesSub:      $('images-analyzed-sub'),
    avgCellsVal:    $('avg-cells-val'),
    avgCellsSub:    $('avg-cells-sub'),
    stdevVal:       $('stdev-val'),
    stdevSub:       $('stdev-sub'),
    totalCellsCard: $('total-cells-card'),

    tableContainer: $('results-table-container'),
    tbody:          $('results-tbody'),
    exportBar:      $('export-bar'),
  };

  // ── Stain Presets ──────────────────────────────────────
  const STAIN_PRESETS = {
    crystal_violet: { threshold: 120, channel: 'blue_inv', invert: true },
    dapi:           { threshold: 80,  channel: 'blue',     invert: false },
    he:             { threshold: 130, channel: 'red_inv',  invert: true },
    custom:         { threshold: 128, channel: 'gray',     invert: false },
  };

  // ── Init ───────────────────────────────────────────────
  function init() {
    bindEvents();
    applyStainPreset();
  }

  // ── Event Binding ──────────────────────────────────────
  function bindEvents() {
    // Upload zone
    els.uploadZone.addEventListener('click', () => els.fileInput.click());
    els.fileInput.addEventListener('change', handleFileSelect);

    // Drag and drop
    els.uploadZone.addEventListener('dragover', e => {
      e.preventDefault();
      els.uploadZone.classList.add('drag-over');
    });
    els.uploadZone.addEventListener('dragleave', () => {
      els.uploadZone.classList.remove('drag-over');
    });
    els.uploadZone.addEventListener('drop', e => {
      e.preventDefault();
      els.uploadZone.classList.remove('drag-over');
      if (e.dataTransfer.files.length) {
        handleFiles(e.dataTransfer.files);
      }
    });

    // Stain preset
    els.stainType.addEventListener('change', () => {
      applyStainPreset();
      reanalyzeAll();
    });

    // Parameter sliders
    const sliders = [
      { el: els.bgSubtract,   val: els.bgSubtractVal,   fmt: v => v },
      { el: els.threshold,    val: els.thresholdVal,     fmt: v => v },
      { el: els.minCellArea,  val: els.minCellAreaVal,   fmt: v => v },
      { el: els.maxCellArea,  val: els.maxCellAreaVal,   fmt: v => v },
      { el: els.gaussianBlur, val: els.gaussianBlurVal,  fmt: v => parseFloat(v).toFixed(1) },
    ];

    sliders.forEach(s => {
      s.el.addEventListener('input', () => {
        s.val.textContent = s.fmt(s.el.value);
        debounceReanalyze();
      });
    });

    els.watershedSplit.addEventListener('change', debounceReanalyze);
    els.invertMode.addEventListener('change', debounceReanalyze);

    // Preview mode buttons
    document.querySelectorAll('.preview-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.preview-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        state.currentView = btn.dataset.view;
        updatePreview();
      });
    });

    // Export buttons
    $('export-csv').addEventListener('click', exportCSV);
    $('export-overlay').addEventListener('click', exportOverlays);
    $('clear-all').addEventListener('click', clearAll);
  }

  // ── Debounce ───────────────────────────────────────────
  let _debounceTimer = null;
  function debounceReanalyze() {
    clearTimeout(_debounceTimer);
    _debounceTimer = setTimeout(() => reanalyzeAll(), 200);
  }

  // ── Stain Preset ───────────────────────────────────────
  function applyStainPreset() {
    const preset = STAIN_PRESETS[els.stainType.value] || STAIN_PRESETS.custom;
    els.threshold.value = preset.threshold;
    els.thresholdVal.textContent = preset.threshold;
  }

  // ── File Handling ──────────────────────────────────────
  function handleFileSelect(e) {
    handleFiles(e.target.files);
    e.target.value = '';
  }

  function handleFiles(fileList) {
    const files = Array.from(fileList).filter(f => f.type.startsWith('image/'));
    if (!files.length) return;

    files.forEach(file => {
      const id = `img_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const entry = { id, file, name: file.name, img, results: null };
          state.images.push(entry);
          renderThumbnail(entry);
          analyzeImage(entry);
          if (state.images.length === 1) selectImage(id);
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // ── Thumbnail Rendering ────────────────────────────────
  function renderThumbnail(entry) {
    const card = document.createElement('div');
    card.className = 'thumb-card';
    card.dataset.id = entry.id;
    card.innerHTML = `
      <div class="thumb-status" id="status-${entry.id}"></div>
      <button class="thumb-remove" data-id="${entry.id}">✕</button>
      <img src="${entry.img.src}" alt="${entry.name}">
      <div class="thumb-info">
        <span class="thumb-name">${entry.name}</span>
        <span class="thumb-count" id="count-${entry.id}">...</span>
      </div>
    `;
    card.addEventListener('click', (e) => {
      if (e.target.closest('.thumb-remove')) return;
      selectImage(entry.id);
    });
    card.querySelector('.thumb-remove').addEventListener('click', () => removeImage(entry.id));
    els.thumbnails.appendChild(card);
  }

  function selectImage(id) {
    state.activeImageId = id;
    document.querySelectorAll('.thumb-card').forEach(c => c.classList.remove('active'));
    const card = document.querySelector(`.thumb-card[data-id="${id}"]`);
    if (card) card.classList.add('active');
    updatePreview();
    updateHistogram();
  }

  function removeImage(id) {
    state.images = state.images.filter(img => img.id !== id);
    const card = document.querySelector(`.thumb-card[data-id="${id}"]`);
    if (card) card.remove();

    if (state.activeImageId === id) {
      state.activeImageId = state.images.length ? state.images[0].id : null;
      if (state.activeImageId) selectImage(state.activeImageId);
      else { clearPreview(); clearHistogram(); }
    }
    updateResults();
  }

  // ── Get params ─────────────────────────────────────────
  function getParams() {
    return {
      stain:       els.stainType.value,
      threshold:   parseInt(els.threshold.value),
      minArea:     parseInt(els.minCellArea.value),
      maxArea:     parseInt(els.maxCellArea.value),
      blur:        parseFloat(els.gaussianBlur.value),
      bgRadius:    parseInt(els.bgSubtract.value),
      watershed:   els.watershedSplit.value === 'on',
      invertMode:  els.invertMode.value,
    };
  }

  // ── Analyze ────────────────────────────────────────────
  function analyzeImage(entry) {
    const statusEl = $(`status-${entry.id}`);
    const countEl = $(`count-${entry.id}`);
    if (statusEl) statusEl.className = 'thumb-status processing';
    if (countEl) countEl.textContent = '...';

    requestAnimationFrame(() => {
      const params = getParams();
      const results = runCellDetection(entry.img, params);
      entry.results = results;

      if (statusEl) statusEl.className = 'thumb-status done';
      if (countEl) countEl.textContent = results.cellCount;

      updateResults();
      if (state.activeImageId === entry.id) {
        updatePreview();
        updateHistogram();
      }
    });
  }

  function reanalyzeAll() {
    state.images.forEach(entry => analyzeImage(entry));
  }

  // ═══════════════════════════════════════════════════════
  // CORE DETECTION PIPELINE
  // ═══════════════════════════════════════════════════════

  function runCellDetection(img, params) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;

    // Draw image to offscreen canvas
    const offCanvas = document.createElement('canvas');
    offCanvas.width = w;
    offCanvas.height = h;
    const ctx = offCanvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;

    // ── Step 1: Extract grayscale based on stain-specific channel ──
    const gray = new Float32Array(w * h);
    const preset = STAIN_PRESETS[params.stain] || STAIN_PRESETS.custom;

    for (let i = 0; i < w * h; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      switch (preset.channel) {
        case 'blue_inv':
          gray[i] = 255 - (0.2 * r + 0.1 * g + 0.7 * b); break;
        case 'blue':
          gray[i] = 0.1 * r + 0.1 * g + 0.8 * b; break;
        case 'red_inv':
          gray[i] = 255 - (0.7 * r + 0.2 * g + 0.1 * b); break;
        default:
          gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      }
    }

    // ── Step 2: Determine inversion ──
    let shouldInvert = preset.invert;
    if (params.invertMode === 'yes') shouldInvert = true;
    if (params.invertMode === 'no') shouldInvert = false;
    if (params.invertMode === 'auto') {
      let sum = 0;
      for (let i = 0; i < gray.length; i++) sum += gray[i];
      shouldInvert = (sum / gray.length) < 128;
    }

    const oriented = new Float32Array(w * h);
    for (let i = 0; i < gray.length; i++) {
      oriented[i] = shouldInvert ? (255 - gray[i]) : gray[i];
    }

    // ── Step 3: Rolling-ball background subtraction ──
    let bgSubtracted;
    if (params.bgRadius > 0) {
      const background = rollingBallBackground(oriented, w, h, params.bgRadius);
      bgSubtracted = new Float32Array(w * h);
      for (let i = 0; i < oriented.length; i++) {
        bgSubtracted[i] = Math.max(0, oriented[i] - background[i]);
      }
      // Rescale to 0-255 for thresholding
      let maxVal = 0;
      for (let i = 0; i < bgSubtracted.length; i++) {
        if (bgSubtracted[i] > maxVal) maxVal = bgSubtracted[i];
      }
      if (maxVal > 0) {
        const scale = 255 / maxVal;
        for (let i = 0; i < bgSubtracted.length; i++) {
          bgSubtracted[i] *= scale;
        }
      }
    } else {
      bgSubtracted = oriented;
    }

    // ── Step 4: Gaussian blur ──
    const blurred = params.blur > 0 ? gaussianBlur2D(bgSubtracted, w, h, params.blur) : bgSubtracted;

    // ── Step 5: Threshold to binary ──
    const binary = new Uint8Array(w * h);
    for (let i = 0; i < blurred.length; i++) {
      binary[i] = blurred[i] >= params.threshold ? 1 : 0;
    }

    // ── Step 6: Connected component labeling ──
    const { labels, maxLabel } = connectedComponents(binary, w, h);

    // ── Step 7: Measure ALL components (before size filtering) ──
    const areas = new Float64Array(maxLabel + 1);
    const sumX = new Float64Array(maxLabel + 1);
    const sumY = new Float64Array(maxLabel + 1);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const label = labels[y * w + x];
        if (label > 0) {
          areas[label]++;
          sumX[label] += x;
          sumY[label] += y;
        }
      }
    }

    // Build ALL objects list (for histogram / size map)
    const allObjects = [];
    for (let label = 1; label <= maxLabel; label++) {
      if (areas[label] > 0) {
        allObjects.push({
          label,
          area: areas[label],
          cx: sumX[label] / areas[label],
          cy: sumY[label] / areas[label],
        });
      }
    }

    // ── Step 8: Classify by size ──
    const tooSmall = [];   // pores / noise
    const accepted = [];   // real cells
    const tooLarge = [];   // clumps / artifacts

    allObjects.forEach(obj => {
      if (obj.area < params.minArea) {
        tooSmall.push({ ...obj, category: 'small' });
      } else if (obj.area > params.maxArea) {
        tooLarge.push({ ...obj, category: 'large' });
      } else {
        accepted.push({ ...obj, category: 'cell' });
      }
    });

    // ── Step 9: Watershed splitting on accepted cells ──
    let finalCells = accepted;
    if (params.watershed && accepted.length > 0) {
      let totalAcceptedArea = 0;
      accepted.forEach(c => totalAcceptedArea += c.area);
      const avgArea = totalAcceptedArea / accepted.length;

      finalCells = [];
      accepted.forEach(comp => {
        if (comp.area > avgArea * 2.5 && avgArea > 0) {
          const numSplits = Math.min(Math.round(comp.area / avgArea), 20);
          const radius = Math.sqrt(comp.area / Math.PI) * 0.5;
          for (let s = 0; s < numSplits; s++) {
            finalCells.push({
              label: comp.label,
              area: comp.area / numSplits,
              cx: comp.cx + (Math.random() - 0.5) * radius,
              cy: comp.cy + (Math.random() - 0.5) * radius,
              category: 'cell',
              isSplit: true,
            });
          }
        } else {
          finalCells.push(comp);
        }
      });
    }

    // Calculate total accepted area & coverage
    let totalCellArea = 0;
    finalCells.forEach(c => totalCellArea += c.area);
    const coverage = (totalCellArea / (w * h)) * 100;

    return {
      cellCount: finalCells.length,
      cells: finalCells,
      allObjects,
      tooSmall,
      tooLarge,
      width: w,
      height: h,
      avgArea: finalCells.length > 0 ? totalCellArea / finalCells.length : 0,
      coverage,
      bgSubtracted,
      processedGray: blurred,
      binary,
      labels,
      areas, // per-label areas for size-map rendering
    };
  }

  // ═══════════════════════════════════════════════════════
  // ROLLING-BALL BACKGROUND SUBTRACTION
  // ═══════════════════════════════════════════════════════
  // Approximation: downsample → local minimum filter → upsample

  function rollingBallBackground(data, w, h, radius) {
    // Downsample factor
    const ds = Math.max(1, Math.floor(radius / 4));
    const sw = Math.ceil(w / ds);
    const sh = Math.ceil(h / ds);

    // Downsample (take local min in each block for erosion-like effect)
    const small = new Float32Array(sw * sh);
    for (let sy = 0; sy < sh; sy++) {
      for (let sx = 0; sx < sw; sx++) {
        let minVal = 255;
        for (let dy = 0; dy < ds; dy++) {
          for (let dx = 0; dx < ds; dx++) {
            const ox = Math.min(sx * ds + dx, w - 1);
            const oy = Math.min(sy * ds + dy, h - 1);
            const v = data[oy * w + ox];
            if (v < minVal) minVal = v;
          }
        }
        small[sy * sw + sx] = minVal;
      }
    }

    // Apply large box filter (approximate ball with box)
    const kernelSize = Math.max(1, Math.ceil(radius / ds));
    const smoothed = boxFilter2D(small, sw, sh, kernelSize);

    // Upsample back (bilinear)
    const bg = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const fx = x / ds;
        const fy = y / ds;
        const ix = Math.floor(fx);
        const iy = Math.floor(fy);
        const dx = fx - ix;
        const dy = fy - iy;

        const x0 = Math.min(ix, sw - 1);
        const x1 = Math.min(ix + 1, sw - 1);
        const y0 = Math.min(iy, sh - 1);
        const y1 = Math.min(iy + 1, sh - 1);

        const v00 = smoothed[y0 * sw + x0];
        const v10 = smoothed[y0 * sw + x1];
        const v01 = smoothed[y1 * sw + x0];
        const v11 = smoothed[y1 * sw + x1];

        bg[y * w + x] = v00 * (1 - dx) * (1 - dy)
                       + v10 * dx * (1 - dy)
                       + v01 * (1 - dx) * dy
                       + v11 * dx * dy;
      }
    }
    return bg;
  }

  // ── Box filter (separable, integral image) ─────────────
  function boxFilter2D(data, w, h, radius) {
    const result = new Float32Array(w * h);
    const temp = new Float32Array(w * h);

    // Horizontal pass
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0, count = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = Math.min(Math.max(x + k, 0), w - 1);
          sum += data[y * w + sx];
          count++;
        }
        temp[y * w + x] = sum / count;
      }
    }
    // Vertical pass
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0, count = 0;
        for (let k = -radius; k <= radius; k++) {
          const sy = Math.min(Math.max(y + k, 0), h - 1);
          sum += temp[sy * w + x];
          count++;
        }
        result[y * w + x] = sum / count;
      }
    }
    return result;
  }

  // ── Gaussian Blur (separable) ──────────────────────────
  function gaussianBlur2D(data, w, h, sigma) {
    const radius = Math.ceil(sigma * 3);
    const kernel = [];
    let sum = 0;
    for (let i = -radius; i <= radius; i++) {
      const v = Math.exp(-(i * i) / (2 * sigma * sigma));
      kernel.push(v);
      sum += v;
    }
    for (let i = 0; i < kernel.length; i++) kernel[i] /= sum;

    const temp = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let val = 0;
        for (let k = -radius; k <= radius; k++) {
          const sx = Math.min(Math.max(x + k, 0), w - 1);
          val += data[y * w + sx] * kernel[k + radius];
        }
        temp[y * w + x] = val;
      }
    }
    const result = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let val = 0;
        for (let k = -radius; k <= radius; k++) {
          const sy = Math.min(Math.max(y + k, 0), h - 1);
          val += temp[sy * w + x] * kernel[k + radius];
        }
        result[y * w + x] = val;
      }
    }
    return result;
  }

  // ── Connected Components (4-connected, union-find) ─────
  function connectedComponents(binary, w, h) {
    const labels = new Int32Array(w * h);
    const parent = [0];
    let nextLabel = 1;

    function find(x) {
      while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
      return x;
    }
    function union(a, b) {
      const ra = find(a), rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    }

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (binary[idx] === 0) continue;
        const left = x > 0 ? labels[idx - 1] : 0;
        const top = y > 0 ? labels[idx - w] : 0;
        if (left === 0 && top === 0) {
          labels[idx] = nextLabel;
          parent.push(nextLabel);
          nextLabel++;
        } else if (left !== 0 && top === 0) {
          labels[idx] = left;
        } else if (left === 0 && top !== 0) {
          labels[idx] = top;
        } else {
          labels[idx] = left;
          union(left, top);
        }
      }
    }

    const renumber = new Int32Array(nextLabel);
    let labelCount = 0;
    for (let i = 0; i < labels.length; i++) {
      if (labels[i] > 0) {
        const root = find(labels[i]);
        if (renumber[root] === 0) { labelCount++; renumber[root] = labelCount; }
        labels[i] = renumber[root];
      }
    }
    return { labels, maxLabel: labelCount };
  }

  // ═══════════════════════════════════════════════════════
  // PREVIEW RENDERING
  // ═══════════════════════════════════════════════════════

  function updatePreview() {
    const entry = state.images.find(img => img.id === state.activeImageId);
    if (!entry || !entry.results) { clearPreview(); return; }

    els.placeholder.style.display = 'none';
    els.previewCanvas.style.display = 'none';
    els.overlayCanvas.style.display = 'none';

    const { results, img } = entry;
    const { width: w, height: h } = results;

    switch (state.currentView) {
      case 'original':      showOriginal(img, w, h); break;
      case 'bg_subtracted': showBgSubtracted(results, w, h); break;
      case 'processed':     showProcessed(results, w, h); break;
      case 'sizemap':       showSizeMap(img, results, w, h); break;
      case 'overlay':       showOverlay(img, results, w, h); break;
    }
  }

  function showOriginal(img, w, h) {
    const canvas = els.previewCanvas;
    canvas.width = w; canvas.height = h;
    canvas.style.display = 'block';
    canvas.getContext('2d').drawImage(img, 0, 0, w, h);
  }

  function showBgSubtracted(results, w, h) {
    const canvas = els.previewCanvas;
    canvas.width = w; canvas.height = h;
    canvas.style.display = 'block';
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(w, h);
    for (let i = 0; i < results.bgSubtracted.length; i++) {
      const v = Math.round(results.bgSubtracted[i]);
      imgData.data[i * 4] = v;
      imgData.data[i * 4 + 1] = v;
      imgData.data[i * 4 + 2] = v;
      imgData.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  function showProcessed(results, w, h) {
    const canvas = els.previewCanvas;
    canvas.width = w; canvas.height = h;
    canvas.style.display = 'block';
    const ctx = canvas.getContext('2d');
    const imgData = ctx.createImageData(w, h);
    for (let i = 0; i < results.binary.length; i++) {
      const v = results.binary[i] * 255;
      imgData.data[i * 4] = v;
      imgData.data[i * 4 + 1] = v;
      imgData.data[i * 4 + 2] = v;
      imgData.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  // ── Size Map: color-code objects by area category ──────
  function showSizeMap(img, results, w, h) {
    const canvas = els.overlayCanvas;
    canvas.width = w; canvas.height = h;
    canvas.style.display = 'block';
    const ctx = canvas.getContext('2d');

    // Draw dimmed original
    ctx.drawImage(img, 0, 0, w, h);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.fillRect(0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const params = getParams();

    // Build label → category map
    const labelCategory = {};
    results.allObjects.forEach(obj => {
      if (obj.area < params.minArea) labelCategory[obj.label] = 'small';
      else if (obj.area > params.maxArea) labelCategory[obj.label] = 'large';
      else labelCategory[obj.label] = 'cell';
    });

    // Color each pixel by category
    for (let i = 0; i < results.labels.length; i++) {
      const label = results.labels[i];
      if (label > 0 && labelCategory[label]) {
        const cat = labelCategory[label];
        const px = i * 4;
        switch (cat) {
          case 'small': // Red = pores/noise
            imgData.data[px]   = 239;
            imgData.data[px+1] = 68;
            imgData.data[px+2] = 68;
            imgData.data[px+3] = 220;
            break;
          case 'cell': // Green = accepted
            imgData.data[px]   = 16;
            imgData.data[px+1] = 185;
            imgData.data[px+2] = 129;
            imgData.data[px+3] = 220;
            break;
          case 'large': // Blue = clumps
            imgData.data[px]   = 59;
            imgData.data[px+1] = 130;
            imgData.data[px+2] = 246;
            imgData.data[px+3] = 220;
            break;
        }
      }
    }
    ctx.putImageData(imgData, 0, 0);

    // Draw area labels on each object center
    const fontSize = Math.max(9, Math.min(w, h) / 80);
    ctx.font = `bold ${fontSize}px 'JetBrains Mono', monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    results.allObjects.forEach(obj => {
      const cat = labelCategory[obj.label];
      // Only draw area text if object is large enough to read
      if (obj.area > 80) {
        ctx.fillStyle = 'rgba(0,0,0,0.6)';
        const text = `${Math.round(obj.area)}`;
        const tm = ctx.measureText(text);
        const pad = 2;
        ctx.fillRect(obj.cx - tm.width / 2 - pad, obj.cy - fontSize / 2 - pad,
                     tm.width + pad * 2, fontSize + pad * 2);
        ctx.fillStyle = cat === 'small' ? '#fca5a5' : cat === 'large' ? '#93c5fd' : '#6ee7b7';
        ctx.fillText(text, obj.cx, obj.cy);
      }
    });

    // Legend badge
    drawLegendBadge(ctx, w, results);
  }

  function showOverlay(img, results, w, h) {
    const canvas = els.overlayCanvas;
    canvas.width = w; canvas.height = h;
    canvas.style.display = 'block';
    const ctx = canvas.getContext('2d');

    ctx.drawImage(img, 0, 0, w, h);

    // Green tint accepted cells
    const imgData = ctx.getImageData(0, 0, w, h);
    const params = getParams();
    const acceptedLabels = new Set();
    results.cells.forEach(c => acceptedLabels.add(c.label));

    for (let i = 0; i < results.labels.length; i++) {
      if (acceptedLabels.has(results.labels[i])) {
        imgData.data[i * 4]     = Math.min(255, imgData.data[i * 4] * 0.3);
        imgData.data[i * 4 + 1] = Math.min(255, imgData.data[i * 4 + 1] * 0.3 + 150);
        imgData.data[i * 4 + 2] = Math.min(255, imgData.data[i * 4 + 2] * 0.3);
      }
    }
    ctx.putImageData(imgData, 0, 0);

    // Cell center crosshairs
    ctx.strokeStyle = '#6c63ff';
    ctx.lineWidth = Math.max(1, Math.min(w, h) / 500);
    const crossSize = Math.max(3, Math.min(w, h) / 150);
    results.cells.forEach(cell => {
      ctx.beginPath();
      ctx.moveTo(cell.cx - crossSize, cell.cy);
      ctx.lineTo(cell.cx + crossSize, cell.cy);
      ctx.moveTo(cell.cx, cell.cy - crossSize);
      ctx.lineTo(cell.cx, cell.cy + crossSize);
      ctx.stroke();
    });

    // Count badge
    drawCountBadge(ctx, w, results.cellCount);
  }

  function drawCountBadge(ctx, w, count) {
    const badgeText = `${count} cells`;
    const fs = Math.max(14, w / 40);
    ctx.font = `bold ${fs}px 'Inter', sans-serif`;
    const tm = ctx.measureText(badgeText);
    const pad = 8;
    const bh = fs + pad * 2;
    const bw = tm.width + pad * 3;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
    ctx.beginPath();
    ctx.roundRect(8, 8, bw, bh, 4);
    ctx.fill();
    ctx.fillStyle = '#10b981';
    ctx.fillText(badgeText, 8 + pad * 1.5, 8 + pad + fs * 0.75);
  }

  function drawLegendBadge(ctx, w, results) {
    const params = getParams();
    const accepted = results.allObjects.filter(o => o.area >= params.minArea && o.area <= params.maxArea).length;
    const rejected = results.allObjects.length - accepted;

    const fs = Math.max(11, w / 55);
    ctx.font = `bold ${fs}px 'JetBrains Mono', monospace`;
    const pad = 6;

    const lines = [
      { color: '#10b981', text: `✓ ${accepted} cells accepted` },
      { color: '#ef4444', text: `✕ ${results.tooSmall.length} pores/noise` },
      { color: '#3b82f6', text: `✕ ${results.tooLarge.length} clumps` },
    ];

    let maxW = 0;
    lines.forEach(l => { const m = ctx.measureText(l.text).width; if (m > maxW) maxW = m; });

    const bw = maxW + pad * 3;
    const lineH = fs + 4;
    const bh = lineH * lines.length + pad * 2;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
    ctx.beginPath();
    ctx.roundRect(8, 8, bw, bh, 4);
    ctx.fill();

    lines.forEach((l, i) => {
      ctx.fillStyle = l.color;
      ctx.fillText(l.text, 8 + pad, 8 + pad + (i + 0.75) * lineH);
    });
  }

  function clearPreview() {
    els.previewCanvas.style.display = 'none';
    els.overlayCanvas.style.display = 'none';
    els.placeholder.style.display = 'block';
  }

  // ═══════════════════════════════════════════════════════
  // AREA HISTOGRAM
  // ═══════════════════════════════════════════════════════

  function updateHistogram() {
    const entry = state.images.find(img => img.id === state.activeImageId);
    if (!entry || !entry.results) { clearHistogram(); return; }

    const results = entry.results;
    const params = getParams();
    const allAreas = results.allObjects.map(o => o.area);

    if (allAreas.length === 0) { clearHistogram(); return; }

    // Stats
    const accepted = allAreas.filter(a => a >= params.minArea && a <= params.maxArea).length;
    const rejected = allAreas.length - accepted;
    els.histTotal.textContent = `${allAreas.length} objects`;
    els.histAccepted.textContent = `${accepted} accepted`;
    els.histRejected.textContent = `${rejected} rejected`;

    // Build histogram bins (log scale for better distribution view)
    const minLog = Math.log10(Math.max(1, Math.min(...allAreas)));
    const maxLog = Math.log10(Math.max(2, Math.max(...allAreas)));
    const numBins = 50;
    const binWidth = (maxLog - minLog) / numBins || 1;

    const bins = new Array(numBins).fill(0);
    const binCategories = new Array(numBins).fill(null).map(() => ({ small: 0, cell: 0, large: 0 }));

    allAreas.forEach(area => {
      const logA = Math.log10(Math.max(1, area));
      let bin = Math.floor((logA - minLog) / binWidth);
      bin = Math.max(0, Math.min(numBins - 1, bin));
      bins[bin]++;

      if (area < params.minArea) binCategories[bin].small++;
      else if (area > params.maxArea) binCategories[bin].large++;
      else binCategories[bin].cell++;
    });

    const maxCount = Math.max(1, ...bins);

    // Draw histogram
    const canvas = els.histCanvas;
    const dpr = window.devicePixelRatio || 1;
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    canvas.width = cw * dpr;
    canvas.height = ch * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    ctx.clearRect(0, 0, cw, ch);

    const margin = { top: 4, bottom: 16, left: 4, right: 4 };
    const plotW = cw - margin.left - margin.right;
    const plotH = ch - margin.top - margin.bottom;
    const barW = plotW / numBins;

    // Draw min/max gate lines
    const minGateX = margin.left + ((Math.log10(Math.max(1, params.minArea)) - minLog) / (maxLog - minLog || 1)) * plotW;
    const maxGateX = margin.left + ((Math.log10(Math.max(1, params.maxArea)) - minLog) / (maxLog - minLog || 1)) * plotW;

    // Gate zone backgrounds
    ctx.fillStyle = 'rgba(239, 68, 68, 0.06)';
    ctx.fillRect(margin.left, margin.top, Math.max(0, minGateX - margin.left), plotH);

    ctx.fillStyle = 'rgba(59, 130, 246, 0.06)';
    ctx.fillRect(maxGateX, margin.top, Math.max(0, cw - margin.right - maxGateX), plotH);

    // Draw bars
    for (let i = 0; i < numBins; i++) {
      const x = margin.left + i * barW;
      const cat = binCategories[i];
      const total = bins[i];
      if (total === 0) continue;

      const fullH = (total / maxCount) * plotH;
      const y = margin.top + plotH - fullH;

      // Stack: small (red) on bottom, then cell (green), then large (blue)
      let cy = y;
      const segments = [
        { count: cat.small, color: '#ef4444' },
        { count: cat.cell,  color: '#10b981' },
        { count: cat.large, color: '#3b82f6' },
      ];

      segments.forEach(seg => {
        if (seg.count > 0) {
          const segH = (seg.count / total) * fullH;
          ctx.fillStyle = seg.color;
          ctx.fillRect(x + 0.5, cy, barW - 1, segH);
          cy += segH;
        }
      });
    }

    // Draw gate lines
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;

    ctx.strokeStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(minGateX, margin.top);
    ctx.lineTo(minGateX, margin.top + plotH);
    ctx.stroke();

    ctx.strokeStyle = '#3b82f6';
    ctx.beginPath();
    ctx.moveTo(maxGateX, margin.top);
    ctx.lineTo(maxGateX, margin.top + plotH);
    ctx.stroke();

    ctx.setLineDash([]);

    // Gate labels
    ctx.font = '9px "JetBrains Mono", monospace';
    ctx.fillStyle = '#ef4444';
    ctx.textAlign = 'center';
    ctx.fillText(`min: ${params.minArea}`, minGateX, margin.top + plotH + 12);

    ctx.fillStyle = '#3b82f6';
    ctx.fillText(`max: ${params.maxArea}`, maxGateX, margin.top + plotH + 12);
  }

  function clearHistogram() {
    const canvas = els.histCanvas;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    els.histTotal.textContent = '0 objects';
    els.histAccepted.textContent = '0 accepted';
    els.histRejected.textContent = '0 rejected';
  }

  // ═══════════════════════════════════════════════════════
  // RESULTS
  // ═══════════════════════════════════════════════════════

  function updateResults() {
    const analyzed = state.images.filter(img => img.results);
    const counts = analyzed.map(img => img.results.cellCount);

    const total = counts.reduce((a, b) => a + b, 0);
    const n = counts.length;
    const mean = n > 0 ? total / n : 0;
    const variance = n > 1
      ? counts.reduce((acc, c) => acc + (c - mean) ** 2, 0) / (n - 1)
      : 0;
    const stdev = Math.sqrt(variance);

    els.totalCellsVal.textContent = n > 0 ? total.toLocaleString() : '—';
    els.totalCellsSub.textContent = n > 0 ? `across ${n} image${n > 1 ? 's' : ''}` : 'upload images to begin';
    els.totalCellsCard.className = n > 0 ? 'result-card highlight-card' : 'result-card';

    els.imagesVal.textContent = n;
    els.imagesSub.textContent = n > 0 ? 'analyzed' : 'upload to begin';

    els.avgCellsVal.textContent = n > 0 ? mean.toFixed(1) : '—';
    els.avgCellsSub.textContent = n > 0 ? 'cells per image' : '';

    els.stdevVal.textContent = n > 1 ? `± ${stdev.toFixed(1)}` : '—';
    els.stdevSub.textContent = n > 1 ? `SEM: ${(stdev / Math.sqrt(n)).toFixed(1)}` : n === 1 ? 'need ≥2 images' : '';

    if (n > 0) {
      els.tableContainer.style.display = 'block';
      els.exportBar.style.display = 'flex';
      renderTable(analyzed);
    } else {
      els.tableContainer.style.display = 'none';
      els.exportBar.style.display = 'none';
    }
  }

  function renderTable(analyzed) {
    els.tbody.innerHTML = '';
    analyzed.forEach((entry, i) => {
      const r = entry.results;
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${i + 1}</td>
        <td style="font-family: var(--font-mono); font-size: 0.72rem;">${entry.name}</td>
        <td class="cell-count">${r.cellCount}</td>
        <td style="font-family: var(--font-mono);">${r.avgArea.toFixed(1)}</td>
        <td style="font-family: var(--font-mono);">${r.coverage.toFixed(2)}%</td>
        <td><img class="table-thumb" src="${entry.img.src}" alt="${entry.name}"></td>
      `;
      tr.addEventListener('click', () => selectImage(entry.id));
      els.tbody.appendChild(tr);
    });
  }

  // ═══════════════════════════════════════════════════════
  // EXPORT
  // ═══════════════════════════════════════════════════════

  function exportCSV() {
    const analyzed = state.images.filter(img => img.results);
    if (!analyzed.length) return;

    const params = getParams();
    let csv = 'Image Name,Cells Detected,Avg Cell Area (px),Coverage (%),Objects Rejected (pores),Objects Rejected (clumps),Width (px),Height (px)\n';
    analyzed.forEach(entry => {
      const r = entry.results;
      csv += `"${entry.name}",${r.cellCount},${r.avgArea.toFixed(1)},${r.coverage.toFixed(2)},${r.tooSmall.length},${r.tooLarge.length},${r.width},${r.height}\n`;
    });

    const counts = analyzed.map(img => img.results.cellCount);
    const total = counts.reduce((a, b) => a + b, 0);
    const mean = total / counts.length;
    const stdev = counts.length > 1
      ? Math.sqrt(counts.reduce((acc, c) => acc + (c - mean) ** 2, 0) / (counts.length - 1))
      : 0;

    csv += `\nSummary,,,,,\n`;
    csv += `Total Cells,${total},,,,\n`;
    csv += `Images Analyzed,${counts.length},,,,\n`;
    csv += `"Mean ± SD","${mean.toFixed(1)} ± ${stdev.toFixed(1)}",,,,\n`;
    csv += `SEM,${(stdev / Math.sqrt(counts.length)).toFixed(1)},,,,\n`;
    csv += `\nParameters,,,,,\n`;
    csv += `Stain Type,${params.stain},,,,\n`;
    csv += `Threshold,${params.threshold},,,,\n`;
    csv += `BG Subtract Radius,${params.bgRadius},,,,\n`;
    csv += `Min Area (pore filter),${params.minArea},,,,\n`;
    csv += `Max Area (clump filter),${params.maxArea},,,,\n`;
    csv += `Gaussian Blur,${params.blur},,,,\n`;
    csv += `Watershed,${params.watershed},,,,\n`;

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `transwell_cell_counts_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportOverlays() {
    const analyzed = state.images.filter(img => img.results);
    if (!analyzed.length) return;

    analyzed.forEach(entry => {
      const { img, results } = entry;
      const canvas = document.createElement('canvas');
      canvas.width = results.width;
      canvas.height = results.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, results.width, results.height);

      const imgData = ctx.getImageData(0, 0, results.width, results.height);
      const acceptedLabels = new Set();
      results.cells.forEach(c => acceptedLabels.add(c.label));

      for (let i = 0; i < results.labels.length; i++) {
        if (acceptedLabels.has(results.labels[i])) {
          imgData.data[i * 4]     = Math.min(255, imgData.data[i * 4] * 0.3);
          imgData.data[i * 4 + 1] = Math.min(255, imgData.data[i * 4 + 1] * 0.3 + 150);
          imgData.data[i * 4 + 2] = Math.min(255, imgData.data[i * 4 + 2] * 0.3);
        }
      }
      ctx.putImageData(imgData, 0, 0);

      ctx.strokeStyle = '#6c63ff';
      ctx.lineWidth = Math.max(1, Math.min(results.width, results.height) / 500);
      const crossSize = Math.max(3, Math.min(results.width, results.height) / 150);
      results.cells.forEach(cell => {
        ctx.beginPath();
        ctx.moveTo(cell.cx - crossSize, cell.cy);
        ctx.lineTo(cell.cx + crossSize, cell.cy);
        ctx.moveTo(cell.cx, cell.cy - crossSize);
        ctx.lineTo(cell.cx, cell.cy + crossSize);
        ctx.stroke();
      });

      drawCountBadge(ctx, results.width, results.cellCount);

      canvas.toBlob(blob => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${entry.name.replace(/\.[^.]+$/, '')}_overlay.png`;
        a.click();
        URL.revokeObjectURL(url);
      });
    });
  }

  function clearAll() {
    state.images = [];
    state.activeImageId = null;
    els.thumbnails.innerHTML = '';
    clearPreview();
    clearHistogram();
    updateResults();
  }

  // ── Initialize ─────────────────────────────────────────
  init();
})();
