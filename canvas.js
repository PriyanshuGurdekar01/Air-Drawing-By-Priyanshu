/**
 * canvas.js — Core Drawing Engine (Professional Edition)
 *
 * Shape Auto-Detect & Snap:
 *   Circle, Ellipse, Rectangle, Square, Triangle,
 *   Pentagon, Hexagon, Star (5-point), Arrow, Line
 *
 * Other Features:
 *   Solid | Neon | Rainbow | Spray brush modes
 *   Two layers (FG / BG), Undo stack, Scale mode
 *   Fixed eraser (both layers simultaneously)
 */

const CanvasManager = (() => {

  // ── Canvas refs ───────────────────────────────────────────────
  let fgCanvas, fgCtx;
  let bgCanvas, bgCtx;
  let _previewCanvas, _previewCtx;   // ghost preview layer

  // ── Brush state ───────────────────────────────────────────────
  let isDrawing  = false;
  let lastX = 0, lastY = 0;
  let brushColor = '#ef4444';
  let brushSize  = 6;
  let isErasing  = false;
  let brushMode  = 'solid';
  let _rainbowHue = 0;
  let activeLayer = 'fg';

  // ── Scale / axis lock ─────────────────────────────────────────
  let scaleModeActive = false;
  let _lockAxis = null;
  let _strokeStartX = 0, _strokeStartY = 0;

  // ── Shape correction ──────────────────────────────────────────
  let shapeCorrectEnabled = true;
  let _strokePoints = [];
  const SHAPE_MIN_POINTS = 10;

  // Callback so toolbar can show a toast with detected shape name
  let _onShapeDetected = null;

  // ── Undo stack ────────────────────────────────────────────────
  const undoStack = [];
  const MAX_UNDO  = 30;

  // ─────────────────────────────────────────────────────────────
  // INIT
  // ─────────────────────────────────────────────────────────────
  function init() {
    fgCanvas = document.getElementById('drawing-canvas');
    fgCtx    = fgCanvas.getContext('2d');
    bgCanvas = document.getElementById('bg-canvas');
    bgCtx    = bgCanvas.getContext('2d');

    // Preview canvas — shows ghost shape while drawing
    _previewCanvas = document.getElementById('preview-canvas');
    _previewCtx    = _previewCanvas ? _previewCanvas.getContext('2d') : null;

    _resizeCanvases();
    window.addEventListener('resize', _resizeCanvases);
  }

  function _resizeCanvases() {
    // Save current content before resize
    let fgSnap = null, bgSnap = null;
    try {
      if (fgCanvas.width > 0 && fgCanvas.height > 0) {
        fgSnap = fgCtx.getImageData(0, 0, fgCanvas.width, fgCanvas.height);
      }
      if (bgCanvas.width > 0 && bgCanvas.height > 0) {
        bgSnap = bgCtx.getImageData(0, 0, bgCanvas.width, bgCanvas.height);
      }
    } catch (e) { /* ignore — canvas may not be ready yet */ }

    fgCanvas.width = bgCanvas.width  = window.innerWidth;
    fgCanvas.height = bgCanvas.height = window.innerHeight;
    if (_previewCanvas) {
      _previewCanvas.width  = window.innerWidth;
      _previewCanvas.height = window.innerHeight;
    }
    if (fgSnap) fgCtx.putImageData(fgSnap, 0, 0);
    if (bgSnap) bgCtx.putImageData(bgSnap, 0, 0);
  }

  function _activeCtx()    { return activeLayer === 'fg' ? fgCtx : bgCtx; }
  function _activeCanvas() { return activeLayer === 'fg' ? fgCanvas : bgCanvas; }

  // ─────────────────────────────────────────────────────────────
  // DRAWING API
  // ─────────────────────────────────────────────────────────────
  function startDraw(x, y) {
    if (isDrawing) return;
    isDrawing = true;
    _pushUndo();
    lastX = x; lastY = y;
    _strokeStartX = x; _strokeStartY = y;
    _lockAxis = null;
    _strokePoints = [{ x, y }];
  }

  function draw(x, y) {
    if (!isDrawing) return;
    let drawX = x, drawY = y;

    if (scaleModeActive) {
      const dx = Math.abs(x - _strokeStartX);
      const dy = Math.abs(y - _strokeStartY);
      if (!_lockAxis && (dx > 8 || dy > 8)) _lockAxis = dx >= dy ? 'H' : 'V';
      if (_lockAxis === 'H') drawY = _strokeStartY;
      else if (_lockAxis === 'V') drawX = _strokeStartX;
    }

    _strokePoints.push({ x: drawX, y: drawY });

    if (isErasing)          _renderErase(drawX, drawY);
    else if (brushMode === 'neon')    _renderNeon(drawX, drawY);
    else if (brushMode === 'rainbow') _renderRainbow(drawX, drawY);
    else if (brushMode === 'spray')   _renderSpray(drawX, drawY);
    else                              _renderSolid(drawX, drawY);

    lastX = drawX; lastY = drawY;

    // Live shape preview ghost
    if (shapeCorrectEnabled && !isErasing && !scaleModeActive
        && _strokePoints.length > 8) {
      _renderShapePreview();
    }
  }

  function stopDraw() {
    if (!isDrawing) return;
    isDrawing = false;
    const ctx = _activeCtx();
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowBlur = 0;

    // Clear preview ghost
    _clearPreview();

    if (shapeCorrectEnabled && !isErasing && !scaleModeActive
        && _strokePoints.length >= SHAPE_MIN_POINTS) {
      _attemptShapeCorrection();
    }

    _strokePoints = [];
    _lockAxis = null;
  }

  // ─────────────────────────────────────────────────────────────
  // BRUSH RENDERERS
  // ─────────────────────────────────────────────────────────────
  function _renderSolid(x, y) {
    const ctx = _activeCtx();
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowBlur = 0;
    ctx.lineWidth = brushSize; ctx.strokeStyle = brushColor;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(x, y); ctx.stroke();
  }

  function _renderNeon(x, y) {
    const ctx = _activeCtx();
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.shadowColor = brushColor; ctx.shadowBlur = brushSize * 4;
    ctx.lineWidth = brushSize * 2; ctx.strokeStyle = brushColor + '55';
    ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(x, y); ctx.stroke();
    ctx.shadowBlur = brushSize; ctx.lineWidth = brushSize * 0.5;
    ctx.strokeStyle = '#ffffff';
    ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(x, y); ctx.stroke();
    ctx.shadowBlur = 0;
  }

  function _renderRainbow(x, y) {
    const ctx = _activeCtx();
    ctx.globalCompositeOperation = 'source-over';
    ctx.shadowBlur = 0; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.lineWidth = brushSize;
    _rainbowHue = (_rainbowHue + 3) % 360;
    ctx.strokeStyle = `hsl(${_rainbowHue},100%,60%)`;
    ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(x, y); ctx.stroke();
  }

  function _renderSpray(x, y) {
    const ctx = _activeCtx();
    ctx.globalCompositeOperation = 'source-over'; ctx.shadowBlur = 0;
    const radius = brushSize * 3, dotCount = Math.max(8, brushSize * 2);
    ctx.fillStyle = brushColor;
    for (let i = 0; i < dotCount; i++) {
      const angle = Math.random() * Math.PI * 2;
      const r = Math.random() * radius;
      ctx.beginPath();
      ctx.arc(x + Math.cos(angle)*r, y + Math.sin(angle)*r, Math.random()*1.5+0.5, 0, Math.PI*2);
      ctx.fill();
    }
  }

  function _renderErase(x, y) {
    const w = Math.max(brushSize * 6, 40);
    [fgCtx, bgCtx].forEach(ctx => {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.shadowBlur = 0; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.lineWidth = w; ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(x, y); ctx.stroke();
      ctx.restore();
    });
  }

  // ─────────────────────────────────────────────────────────────
  // LIVE SHAPE PREVIEW (ghost outline while drawing)
  // ─────────────────────────────────────────────────────────────

  let _lastPreviewType = null;

  function _clearPreview() {
    if (!_previewCtx) return;
    _previewCtx.clearRect(0, 0, _previewCanvas.width, _previewCanvas.height);
    _lastPreviewType = null;
  }

  /**
   * _renderShapePreview — Runs every draw() frame.
   * Quickly classifies the current stroke and draws a dashed ghost
   * on the preview canvas showing what shape will be snapped.
   */
  function _renderShapePreview() {
    if (!_previewCtx) return;
    const pts  = _resample(_strokePoints, 64);
    const bbox = _getBBox(pts);
    if (bbox.w < 20 && bbox.h < 20) { _clearPreview(); return; }

    const closed      = _isClosed(pts, bbox);
    const { cv, meanR } = _circleScore(pts, bbox);
    const aspectRatio = bbox.w / bbox.h;
    const corners     = _findCorners(pts, 28);
    const nc          = corners.length;

    let type = null, pparams = {};

    if (!closed) {
      if (_lineScore(pts) < 0.08) { type = 'line'; pparams = { p0: pts[0], p1: pts[pts.length-1] }; }
    } else {
      if (cv < 0.20 && aspectRatio > 0.75 && aspectRatio < 1.33) {
        type = 'circle'; pparams = { cx: bbox.cx, cy: bbox.cy, r: meanR };
      } else if (nc >= 8 && nc <= 14 && _isStarLike(pts, bbox)) {
        type = 'star'; pparams = { cx: bbox.cx, cy: bbox.cy,
          outerR: Math.max(bbox.w, bbox.h)/2, innerR: Math.min(bbox.w, bbox.h)/4 };
      } else if (nc >= 3 && nc <= 6) {
        if (aspectRatio > 0.80 && aspectRatio < 1.25) {
          const side = (bbox.w + bbox.h) / 2;
          type = 'square'; pparams = { cx: bbox.cx, cy: bbox.cy, side };
        } else {
          type = 'rect'; pparams = { minX: bbox.minX, minY: bbox.minY, w: bbox.w, h: bbox.h };
        }
      } else if (nc >= 2 && nc <= 3) {
        type = 'triangle'; pparams = { pts };
      } else if (nc >= 4 && nc <= 6) {
        type = 'polygon'; pparams = { cx: bbox.cx, cy: bbox.cy, r: Math.min(bbox.w,bbox.h)/2, sides: 5 };
      } else if (nc >= 5 && nc <= 8) {
        type = 'polygon'; pparams = { cx: bbox.cx, cy: bbox.cy, r: Math.min(bbox.w,bbox.h)/2, sides: 6 };
      } else {
        const el = _ellipseScore(pts, bbox);
        if (el.score < 0.25) { type = 'ellipse'; pparams = { cx: bbox.cx, cy: bbox.cy, rx: el.rx, ry: el.ry }; }
      }
    }

    if (!type) { _clearPreview(); return; }
    _lastPreviewType = type;

    const pc = _previewCtx;
    pc.clearRect(0, 0, _previewCanvas.width, _previewCanvas.height);

    // Ghost style — dashed, semi-transparent
    pc.save();
    pc.globalCompositeOperation = 'source-over';
    pc.setLineDash([8, 5]);
    pc.lineWidth   = Math.max(brushSize * 0.8, 2);
    pc.strokeStyle = brushMode === 'rainbow'
      ? `hsla(${_rainbowHue},100%,70%,0.55)`
      : brushColor + '88';
    pc.shadowColor = brushColor;
    pc.shadowBlur  = 6;
    pc.lineCap = 'round'; pc.lineJoin = 'round';
    pc.beginPath();

    switch (type) {
      case 'line':
        pc.moveTo(pparams.p0.x, pparams.p0.y);
        pc.lineTo(pparams.p1.x, pparams.p1.y);
        break;
      case 'circle':
        pc.arc(pparams.cx, pparams.cy, pparams.r, 0, Math.PI*2);
        break;
      case 'ellipse':
        pc.ellipse(pparams.cx, pparams.cy, pparams.rx, pparams.ry, 0, 0, Math.PI*2);
        break;
      case 'square': {
        const h = pparams.side/2;
        pc.rect(pparams.cx-h, pparams.cy-h, pparams.side, pparams.side);
        break;
      }
      case 'rect':
        pc.rect(pparams.minX, pparams.minY, pparams.w, pparams.h);
        break;
      case 'triangle': {
        const tb = _getBBox(pparams.pts);
        const top = pparams.pts.reduce((a,b) => a.y < b.y ? a : b);
        const bl  = pparams.pts.reduce((a,b) =>
          (a.x-tb.cx)**2+(a.y-tb.cy)**2 > (b.x-tb.cx)**2+(b.y-tb.cy)**2 && a.x < tb.cx ? a : b);
        const br  = pparams.pts.reduce((a,b) =>
          (a.x-tb.cx)**2+(a.y-tb.cy)**2 > (b.x-tb.cx)**2+(b.y-tb.cy)**2 && a.x > tb.cx ? a : b);
        pc.moveTo(top.x, top.y); pc.lineTo(bl.x, bl.y); pc.lineTo(br.x, br.y); pc.closePath();
        break;
      }
      case 'polygon': {
        const sa = -Math.PI/2;
        for (let i = 0; i <= pparams.sides; i++) {
          const a = sa + (i/pparams.sides)*Math.PI*2;
          const px = pparams.cx + pparams.r*Math.cos(a);
          const py = pparams.cy + pparams.r*Math.sin(a);
          i === 0 ? pc.moveTo(px,py) : pc.lineTo(px,py);
        }
        pc.closePath();
        break;
      }
      case 'star': {
        const pts5 = 5;
        for (let i = 0; i < pts5*2; i++) {
          const a = -Math.PI/2 + (i/(pts5*2))*Math.PI*2;
          const r2 = i%2===0 ? pparams.outerR : pparams.innerR;
          const px = pparams.cx + r2*Math.cos(a);
          const py = pparams.cy + r2*Math.sin(a);
          i===0 ? pc.moveTo(px,py) : pc.lineTo(px,py);
        }
        pc.closePath();
        break;
      }
    }

    pc.stroke();
    pc.restore();
  }

  // ─────────────────────────────────────────────────────────────
  // SHAPE DETECTION ENGINE
  // ─────────────────────────────────────────────────────────────

  /**
   * _getBoundingBox — min/max/center/width/height of point set
   */
  function _getBBox(pts) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
    }
    return { minX, maxX, minY, maxY,
             w: maxX - minX, h: maxY - minY,
             cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
  }

  /**
   * _resample — Evenly resample stroke to N points for consistent analysis
   */
  function _resample(pts, n) {
    if (pts.length < 2) return pts;
    // Compute total path length
    let totalLen = 0;
    const segs = [];
    for (let i = 1; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - pts[i-1].x, pts[i].y - pts[i-1].y);
      segs.push(d); totalLen += d;
    }
    const interval = totalLen / (n - 1);
    const result = [{ ...pts[0] }];
    let accumulated = 0, segIdx = 0;
    for (let i = 1; i < n - 1; i++) {
      const target = i * interval;
      while (segIdx < segs.length - 1 && accumulated + segs[segIdx] < target) {
        accumulated += segs[segIdx++];
      }
      const t = (target - accumulated) / (segs[segIdx] || 1);
      const p0 = pts[segIdx], p1 = pts[segIdx + 1] || pts[segIdx];
      result.push({ x: p0.x + t * (p1.x - p0.x), y: p0.y + t * (p1.y - p0.y) });
    }
    result.push({ ...pts[pts.length - 1] });
    return result;
  }

  /**
   * _isClosed — checks if stroke start and end are close relative to size
   */
  function _isClosed(pts, bbox) {
    const d = Math.hypot(pts[pts.length-1].x - pts[0].x, pts[pts.length-1].y - pts[0].y);
    const diag = Math.hypot(bbox.w, bbox.h);
    return d < diag * 0.30;
  }

  /**
   * _circleScore — coefficient of variation of distances from centroid.
   * Lower = more circular. < 0.18 is a good circle.
   */
  function _circleScore(pts, bbox) {
    const dists = pts.map(p => Math.hypot(p.x - bbox.cx, p.y - bbox.cy));
    const mean  = dists.reduce((a,b) => a+b, 0) / dists.length;
    const std   = Math.sqrt(dists.reduce((s,d) => s+(d-mean)**2, 0) / dists.length);
    return { cv: std / mean, meanR: mean };
  }

  /**
   * _ellipseScore — fits an ellipse and measures residual.
   * Returns { score, rx, ry } — score < 0.20 is a good ellipse.
   */
  function _ellipseScore(pts, bbox) {
    const rx = bbox.w / 2, ry = bbox.h / 2;
    if (rx < 1 || ry < 1) return { score: 1 };
    let err = 0;
    for (const p of pts) {
      const nx = (p.x - bbox.cx) / rx;
      const ny = (p.y - bbox.cy) / ry;
      err += Math.abs(nx*nx + ny*ny - 1);
    }
    return { score: err / pts.length, rx, ry };
  }

  /**
   * _findCorners — returns corner indices using curvature analysis
   */
  function _findCorners(pts, threshold = 25) {
    const corners = [];
    const step = Math.max(1, Math.floor(pts.length / 50));
    for (let i = step; i < pts.length - step; i += step) {
      const prev = pts[i - step], curr = pts[i], next = pts[i + step];
      const a1 = Math.atan2(curr.y - prev.y, curr.x - prev.x);
      const a2 = Math.atan2(next.y - curr.y, next.x - curr.x);
      let diff = Math.abs(a2 - a1) * (180 / Math.PI);
      if (diff > 180) diff = 360 - diff;
      if (diff > threshold) corners.push(i);
    }
    // Merge corners that are too close together
    const merged = [];
    for (const c of corners) {
      if (!merged.length || c - merged[merged.length-1] > step * 2) merged.push(c);
    }
    return merged;
  }

  /**
   * _lineScore — how straight is the stroke?
   * Returns max perpendicular deviation / stroke length. < 0.06 = line.
   */
  function _lineScore(pts) {
    const p0 = pts[0], p1 = pts[pts.length - 1];
    const len = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    if (len < 1) return 1;
    const dx = (p1.x - p0.x) / len, dy = (p1.y - p0.y) / len;
    let maxDev = 0;
    for (const p of pts) {
      const dev = Math.abs((p.x - p0.x) * dy - (p.y - p0.y) * dx);
      if (dev > maxDev) maxDev = dev;
    }
    return maxDev / len;
  }

  /**
   * _isStarLike — checks if the stroke has alternating in/out radii
   * (5 peaks and 5 valleys from centroid = star)
   */
  function _isStarLike(pts, bbox) {
    const dists = pts.map(p => Math.hypot(p.x - bbox.cx, p.y - bbox.cy));
    // Count direction changes (peaks/valleys)
    let changes = 0;
    for (let i = 1; i < dists.length - 1; i++) {
      const up   = dists[i] > dists[i-1];
      const down = dists[i] > dists[i+1];
      if (up && down) changes++; // local max
    }
    return changes >= 4 && changes <= 7;
  }

  /**
   * _attemptShapeCorrection — Main shape classifier.
   *
   * Detection priority:
   *  1. Line       — nearly straight open stroke
   *  2. Circle     — closed, uniform radius
   *  3. Ellipse    — closed, fits ellipse equation
   *  4. Square     — closed, 4 corners, aspect ≈ 1
   *  5. Rectangle  — closed, 4 corners
   *  6. Triangle   — closed, 3 corners
   *  7. Pentagon   — closed, 5 corners
   *  8. Hexagon    — closed, 6 corners
   *  9. Star       — closed, alternating radii (5-point)
   * 10. Arrow      — open, specific shape
   */
  function _attemptShapeCorrection() {
    const raw  = _strokePoints;
    const pts  = _resample(raw, 128);   // normalise to 128 points
    const bbox = _getBBox(pts);

    // Skip tiny strokes
    if (bbox.w < 25 && bbox.h < 25) return;

    const closed = _isClosed(pts, bbox);

    // ── 1. LINE (open stroke, very straight) ──────────────────
    if (!closed) {
      const ls = _lineScore(pts);
      if (ls < 0.06) {
        _snapShape('line', { p0: pts[0], p1: pts[pts.length - 1] });
        return;
      }
    }

    // Only attempt closed shapes if stroke is closed
    if (!closed) return;

    // ── 2. CIRCLE ─────────────────────────────────────────────
    const { cv, meanR } = _circleScore(pts, bbox);
    const aspectRatio   = bbox.w / bbox.h;
    if (cv < 0.18 && aspectRatio > 0.75 && aspectRatio < 1.33) {
      _snapShape('circle', { cx: bbox.cx, cy: bbox.cy, r: meanR });
      return;
    }

    // ── 3. ELLIPSE ────────────────────────────────────────────
    const ellipse = _ellipseScore(pts, bbox);
    if (ellipse.score < 0.22 && (aspectRatio < 0.65 || aspectRatio > 1.55)) {
      _snapShape('ellipse', { cx: bbox.cx, cy: bbox.cy, rx: ellipse.rx, ry: ellipse.ry });
      return;
    }

    // ── Corner-based shapes ───────────────────────────────────
    const corners = _findCorners(pts, 28);
    const nc      = corners.length;

    // ── 9. STAR (before polygon — star has many corners) ──────
    if (nc >= 8 && nc <= 14 && _isStarLike(pts, bbox)) {
      _snapShape('star', { cx: bbox.cx, cy: bbox.cy,
        outerR: Math.max(bbox.w, bbox.h) / 2,
        innerR: Math.min(bbox.w, bbox.h) / 4 });
      return;
    }

    // ── 4 & 5. SQUARE / RECTANGLE ─────────────────────────────
    if (nc >= 3 && nc <= 6) {
      if (aspectRatio > 0.80 && aspectRatio < 1.25) {
        // Square
        const side = (bbox.w + bbox.h) / 2;
        _snapShape('square', { cx: bbox.cx, cy: bbox.cy, side });
        return;
      }
      // Rectangle
      _snapShape('rect', { minX: bbox.minX, minY: bbox.minY, w: bbox.w, h: bbox.h });
      return;
    }

    // ── 6. TRIANGLE ───────────────────────────────────────────
    if (nc >= 2 && nc <= 3) {
      _snapShape('triangle', { pts });
      return;
    }

    // ── 7. PENTAGON ───────────────────────────────────────────
    if (nc >= 4 && nc <= 6) {
      _snapShape('polygon', { cx: bbox.cx, cy: bbox.cy,
        r: Math.min(bbox.w, bbox.h) / 2, sides: 5 });
      return;
    }

    // ── 8. HEXAGON ────────────────────────────────────────────
    if (nc >= 5 && nc <= 8) {
      _snapShape('polygon', { cx: bbox.cx, cy: bbox.cy,
        r: Math.min(bbox.w, bbox.h) / 2, sides: 6 });
      return;
    }

    // ── Fallback: general ellipse if cv is decent ─────────────
    if (cv < 0.30) {
      _snapShape('ellipse', { cx: bbox.cx, cy: bbox.cy,
        rx: ellipse.rx, ry: ellipse.ry });
    }
  }

  // ─────────────────────────────────────────────────────────────
  // SHAPE SNAP RENDERERS
  // ─────────────────────────────────────────────────────────────

  /**
   * _applyBrushStyle — sets ctx stroke style matching current brush
   */
  function _applyBrushStyle(ctx) {
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineWidth   = brushSize;
    ctx.lineCap     = 'round';
    ctx.lineJoin    = 'round';
    if (brushMode === 'neon') {
      ctx.shadowColor = brushColor;
      ctx.shadowBlur  = brushSize * 4;
      ctx.strokeStyle = brushColor;
    } else if (brushMode === 'rainbow') {
      ctx.shadowBlur  = 0;
      ctx.strokeStyle = `hsl(${_rainbowHue},100%,60%)`;
    } else {
      ctx.shadowBlur  = 0;
      ctx.strokeStyle = brushColor;
    }
  }

  /**
   * _snapShape — Restores canvas to pre-stroke state, then draws perfect shape.
   */
  function _snapShape(type, params) {
    const ctx = _activeCtx();
    const cvs = _activeCanvas();

    // Restore to snapshot taken at startDraw
    const snap = undoStack[undoStack.length - 1];
    if (snap) {
      ctx.clearRect(0, 0, cvs.width, cvs.height);
      const data = activeLayer === 'fg' ? snap.fg : snap.bg;
      if (data) ctx.putImageData(data, 0, 0);
    }

    _applyBrushStyle(ctx);
    ctx.beginPath();

    switch (type) {

      case 'line':
        ctx.moveTo(params.p0.x, params.p0.y);
        ctx.lineTo(params.p1.x, params.p1.y);
        break;

      case 'circle':
        ctx.arc(params.cx, params.cy, params.r, 0, Math.PI * 2);
        break;

      case 'ellipse':
        ctx.ellipse(params.cx, params.cy, params.rx, params.ry, 0, 0, Math.PI * 2);
        break;

      case 'square': {
        const half = params.side / 2;
        ctx.rect(params.cx - half, params.cy - half, params.side, params.side);
        break;
      }

      case 'rect':
        ctx.rect(params.minX, params.minY, params.w, params.h);
        break;

      case 'triangle': {
        // Find 3 best corner points from the stroke
        const tpts = params.pts;
        const bbox2 = _getBBox(tpts);
        // Top-most, bottom-left, bottom-right
        const top = tpts.reduce((a, b) => a.y < b.y ? a : b);
        const bl  = tpts.reduce((a, b) => (a.x - bbox2.cx)**2 + (a.y - bbox2.cy)**2 >
                                           (b.x - bbox2.cx)**2 + (b.y - bbox2.cy)**2 &&
                                           a.x < bbox2.cx ? a : b);
        const br  = tpts.reduce((a, b) => (a.x - bbox2.cx)**2 + (a.y - bbox2.cy)**2 >
                                           (b.x - bbox2.cx)**2 + (b.y - bbox2.cy)**2 &&
                                           a.x > bbox2.cx ? a : b);
        ctx.moveTo(top.x, top.y);
        ctx.lineTo(bl.x, bl.y);
        ctx.lineTo(br.x, br.y);
        ctx.closePath();
        break;
      }

      case 'polygon': {
        // Regular polygon (pentagon, hexagon, etc.)
        const { cx, cy, r, sides } = params;
        const startAngle = -Math.PI / 2; // point up
        for (let i = 0; i <= sides; i++) {
          const angle = startAngle + (i / sides) * Math.PI * 2;
          const px = cx + r * Math.cos(angle);
          const py = cy + r * Math.sin(angle);
          i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
        }
        ctx.closePath();
        break;
      }

      case 'star': {
        // 5-point star
        const { cx, cy, outerR, innerR } = params;
        const points = 5;
        for (let i = 0; i < points * 2; i++) {
          const angle = -Math.PI / 2 + (i / (points * 2)) * Math.PI * 2;
          const r2 = i % 2 === 0 ? outerR : innerR;
          const px = cx + r2 * Math.cos(angle);
          const py = cy + r2 * Math.sin(angle);
          i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
        }
        ctx.closePath();
        break;
      }
    }

    ctx.stroke();
    ctx.shadowBlur = 0;

    // Notify toolbar to show toast
    const polyNames = { 5: 'Pentagon', 6: 'Hexagon', 7: 'Heptagon', 8: 'Octagon' };
    const shapeNames = {
      line: 'Line', circle: 'Circle', ellipse: 'Ellipse',
      square: 'Square', rect: 'Rectangle', triangle: 'Triangle',
      polygon: polyNames[params.sides] || `${params.sides}-gon`,
      star: 'Star ⭐',
    };
    if (_onShapeDetected) {
      _onShapeDetected(shapeNames[type] || type);
    }
  }

  // ─────────────────────────────────────────────────────────────
  // OBJECT GRAB & MOVE  (GRAB gesture)
  // ─────────────────────────────────────────────────────────────

  // Grab state
  let _grabRegion    = null;   // { x, y, w, h } — bounding box of grabbed region
  let _grabbedPixels = null;   // ImageData of the grabbed object
  let _grabOffsetX   = 0;      // pinch point offset from region top-left X
  let _grabOffsetY   = 0;      // pinch point offset from region top-left Y
  let _grabActive    = false;
  let _grabLayer     = 'fg';   // which layer was grabbed from

  // Grab pick radius — how big an area to scan around pinch point to find a seed pixel
  const GRAB_RADIUS = 60;

  /**
   * _floodFillMask — Starting from seed pixel (sx, sy) in the full canvas ImageData,
   * performs a flood-fill to mark ALL connected non-transparent pixels.
   * Returns a Uint8Array mask (1 = belongs to connected object, 0 = not).
   * This ensures the WHOLE stroke/line is grabbed, not just a small region.
   */
  function _floodFillMask(imageData, W, H, sx, sy) {
    const data = imageData.data;
    const mask = new Uint8Array(W * H); // 0 = unvisited, 1 = filled
    const ALPHA_THRESHOLD = 20;

    // Check if seed pixel itself is non-transparent
    const seedIdx = (sy * W + sx) * 4 + 3;
    if (data[seedIdx] <= ALPHA_THRESHOLD) return mask; // nothing at seed

    // BFS flood fill
    const queue = [sy * W + sx];
    mask[sy * W + sx] = 1;

    // We use a generous connectivity check: 8-connected + a small dilation
    // to handle anti-aliased strokes that may have small gaps
    const DILATE = 2; // expand connectivity by N pixels for anti-aliased edges

    let head = 0;
    while (head < queue.length) {
      const pos = queue[head++];
      const px  = pos % W;
      const py  = Math.floor(pos / W);

      for (let dy = -DILATE; dy <= DILATE; dy++) {
        for (let dx = -DILATE; dx <= DILATE; dx++) {
          const nx = px + dx;
          const ny = py + dy;
          if (nx < 0 || nx >= W || ny < 0 || ny >= H) continue;
          const npos = ny * W + nx;
          if (mask[npos]) continue;
          if (data[npos * 4 + 3] > ALPHA_THRESHOLD) {
            mask[npos] = 1;
            queue.push(npos);
          }
        }
      }

      // Safety valve — very large strokes can be slow; cap at 500k pixels
      if (head > 500000) break;
    }

    return mask;
  }

  /**
   * startGrab — Called on first frame of GRAB gesture.
   * 1. Scans a small radius around the pinch point to find a seed pixel.
   * 2. Flood-fills from that seed to find ALL connected pixels (the full stroke).
   * 3. Cuts the whole connected region out and stores it for dragging.
   * Returns true if something was grabbed, false if nothing found.
   */
  function startGrab(pinchX, pinchY) {
    const ctx = _activeCtx();
    const cvs = _activeCanvas();
    const W = cvs.width, H = cvs.height;

    // ── Step 1: find a seed pixel near the pinch point ────────
    const rx = Math.max(0, Math.round(pinchX - GRAB_RADIUS));
    const ry = Math.max(0, Math.round(pinchY - GRAB_RADIUS));
    const rw = Math.min(GRAB_RADIUS * 2, W - rx);
    const rh = Math.min(GRAB_RADIUS * 2, H - ry);

    const sample = ctx.getImageData(rx, ry, rw, rh);
    const ALPHA_THRESHOLD = 20;

    // Find the closest non-transparent pixel to the pinch centre
    let seedX = -1, seedY = -1, bestDist = Infinity;
    for (let py = 0; py < rh; py++) {
      for (let px = 0; px < rw; px++) {
        if (sample.data[(py * rw + px) * 4 + 3] > ALPHA_THRESHOLD) {
          const d = Math.hypot(px - (pinchX - rx), py - (pinchY - ry));
          if (d < bestDist) {
            bestDist = d;
            seedX = rx + px;
            seedY = ry + py;
          }
        }
      }
    }

    if (seedX === -1) return false; // nothing near pinch point

    // ── Step 2: flood-fill the whole canvas to find connected stroke ──
    const fullImageData = ctx.getImageData(0, 0, W, H);
    const mask = _floodFillMask(fullImageData, W, H, seedX, seedY);

    // ── Step 3: compute bounding box of the filled region ─────
    let minX = W, maxX = 0, minY = H, maxY = 0;
    let filledCount = 0;
    for (let py = 0; py < H; py++) {
      for (let px = 0; px < W; px++) {
        if (mask[py * W + px]) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (py < minY) minY = py;
          if (py > maxY) maxY = py;
          filledCount++;
        }
      }
    }

    if (filledCount === 0 || maxX < minX || maxY < minY) return false;

    // Expand bbox slightly for clean anti-aliased edges
    const pad = 6;
    const absX = Math.max(0, minX - pad);
    const absY = Math.max(0, minY - pad);
    const absW = Math.min(W - absX, (maxX - minX) + pad * 2 + 1);
    const absH = Math.min(H - absY, (maxY - minY) + pad * 2 + 1);

    if (absW < 2 || absH < 2) return false;

    // ── Step 4: build grabbed ImageData — only the connected pixels ──
    // We copy pixels that belong to the mask; everything else is transparent
    const grabbed = ctx.createImageData(absW, absH);
    for (let py = 0; py < absH; py++) {
      for (let px = 0; px < absW; px++) {
        const srcX = absX + px;
        const srcY = absY + py;
        if (srcX >= W || srcY >= H) continue;
        const srcPos  = (srcY * W + srcX) * 4;
        const destPos = (py * absW + px) * 4;
        if (mask[srcY * W + srcX]) {
          grabbed.data[destPos]     = fullImageData.data[srcPos];
          grabbed.data[destPos + 1] = fullImageData.data[srcPos + 1];
          grabbed.data[destPos + 2] = fullImageData.data[srcPos + 2];
          grabbed.data[destPos + 3] = fullImageData.data[srcPos + 3];
        }
        // else leave as transparent (already 0)
      }
    }

    // Save undo state before modifying canvas
    _pushUndo();

    // ── Step 5: erase ALL connected pixels from source canvas ─
    // Re-fetch so we have a fresh copy to modify
    const eraseData = ctx.getImageData(0, 0, W, H);
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) {
        eraseData.data[i * 4 + 3] = 0; // set alpha to 0
      }
    }
    ctx.putImageData(eraseData, 0, 0);

    // ── Store grab state ──────────────────────────────────────
    _grabbedPixels = grabbed;
    _grabRegion    = { x: absX, y: absY, w: absW, h: absH };
    // Offset = distance from pinch point to top-left of bounding box
    // This keeps the grabbed object anchored naturally to the pinch
    _grabOffsetX   = pinchX - absX;
    _grabOffsetY   = pinchY - absY;
    _grabLayer     = activeLayer;
    _grabActive    = true;

    return true;
  }

  /**
   * moveGrab — Called every frame while GRAB is held.
   * Renders the grabbed pixels at the new pinch position on the preview canvas.
   */
  function moveGrab(pinchX, pinchY) {
    if (!_grabActive || !_grabbedPixels || !_previewCtx) return;

    const W = _previewCanvas.width;
    const H = _previewCanvas.height;
    _previewCtx.clearRect(0, 0, W, H);

    const drawX = Math.round(pinchX - _grabOffsetX);
    const drawY = Math.round(pinchY - _grabOffsetY);

    // Draw grabbed object on preview canvas with a subtle selection glow
    _previewCtx.save();

    // Selection highlight border
    _previewCtx.shadowColor = 'rgba(34,197,94,0.8)';
    _previewCtx.shadowBlur  = 16;
    _previewCtx.strokeStyle = 'rgba(34,197,94,0.6)';
    _previewCtx.lineWidth   = 2;
    _previewCtx.setLineDash([6, 4]);
    _previewCtx.strokeRect(drawX, drawY, _grabRegion.w, _grabRegion.h);
    _previewCtx.setLineDash([]);

    _previewCtx.restore();

    // Draw the actual grabbed pixels
    _previewCtx.putImageData(_grabbedPixels, drawX, drawY);

    // Update region position for commit
    _grabRegion.x = drawX;
    _grabRegion.y = drawY;
  }

  /**
   * commitGrab — Called when GRAB gesture ends.
   * Pastes the grabbed object at its final position onto the canvas.
   */
  function commitGrab() {
    if (!_grabActive || !_grabbedPixels) {
      _grabActive    = false;
      _grabbedPixels = null;
      _grabRegion    = null;
      if (_previewCtx && _previewCanvas) {
        _previewCtx.clearRect(0, 0, _previewCanvas.width, _previewCanvas.height);
      }
      return;
    }

    // Paste onto the layer it was grabbed from
    const ctx = _grabLayer === 'fg' ? fgCtx : bgCtx;
    ctx.putImageData(_grabbedPixels, _grabRegion.x, _grabRegion.y);

    // Clear preview
    if (_previewCtx && _previewCanvas) {
      _previewCtx.clearRect(0, 0, _previewCanvas.width, _previewCanvas.height);
    }

    _grabActive    = false;
    _grabbedPixels = null;
    _grabRegion    = null;
  }

  /**
   * cancelGrab — Restores grabbed object to original position (undo-based).
   */
  function cancelGrab() {
    if (!_grabActive) return;
    // Undo restores the pre-grab state
    undo();
    if (_previewCtx) _previewCtx.clearRect(0, 0, _previewCanvas.width, _previewCanvas.height);
    _grabActive    = false;
    _grabbedPixels = null;
    _grabRegion    = null;
  }

  /** isGrabbing — returns true while an object is being dragged */
  function isGrabbing() { return _grabActive; }

  // Keep panCanvas/commitPan as no-ops for backward compatibility
  function panCanvas(dx, dy) {}
  function commitPan() {}

  // ─────────────────────────────────────────────────────────────
  // LAYER MANAGEMENT
  // ─────────────────────────────────────────────────────────────
  function setActiveLayer(layer) { activeLayer = layer === 'bg' ? 'bg' : 'fg'; }
  function getActiveLayer()      { return activeLayer; }

  function clearForeground() { _pushUndo(); fgCtx.clearRect(0, 0, fgCanvas.width, fgCanvas.height); }
  function clearBackground() { _pushUndo(); bgCtx.clearRect(0, 0, bgCanvas.width, bgCanvas.height); }
  function clearCanvas() {
    _pushUndo();
    fgCtx.clearRect(0, 0, fgCanvas.width, fgCanvas.height);
    bgCtx.clearRect(0, 0, bgCanvas.width, bgCanvas.height);
  }

  // ─────────────────────────────────────────────────────────────
  // SCALE MODE
  // ─────────────────────────────────────────────────────────────
  function setScaleMode(active) { scaleModeActive = active; }
  function getScaleMode()       { return scaleModeActive; }
  function getLockAxis()        { return _lockAxis; }

  // ─────────────────────────────────────────────────────────────
  // BRUSH / COLOR / SIZE
  // ─────────────────────────────────────────────────────────────
  function setBrushMode(mode)  { brushMode = mode; }
  function getBrushMode()      { return brushMode; }
  function setShapeCorrect(v)  { shapeCorrectEnabled = v; }
  function getShapeCorrect()   { return shapeCorrectEnabled; }
  function setErasing(state)   { isErasing = state; }
  function getErasing()        { return isErasing; }
  function setColor(color)     { brushColor = color; isErasing = false; }
  function getColor()          { return brushColor; }
  function setBrushSize(size)  { brushSize = size; }
  function getBrushSize()      { return brushSize; }
  function onShapeDetected(cb) { _onShapeDetected = cb; }

  // ─────────────────────────────────────────────────────────────
  // UNDO / SAVE
  // ─────────────────────────────────────────────────────────────
  function undo() {
    if (!undoStack.length) return;
    const snap = undoStack.pop();
    if (snap.fg) { fgCtx.clearRect(0,0,fgCanvas.width,fgCanvas.height); fgCtx.putImageData(snap.fg,0,0); }
    if (snap.bg) { bgCtx.clearRect(0,0,bgCanvas.width,bgCanvas.height); bgCtx.putImageData(snap.bg,0,0); }
  }

  function saveImage() {
    const off = document.createElement('canvas');
    off.width = fgCanvas.width; off.height = fgCanvas.height;
    const oc  = off.getContext('2d');
    const vid = document.getElementById('webcam');
    oc.save(); oc.translate(off.width, 0); oc.scale(-1, 1);
    oc.drawImage(vid, 0, 0, off.width, off.height); oc.restore();
    oc.drawImage(bgCanvas, 0, 0);
    oc.drawImage(fgCanvas, 0, 0);
    const a = document.createElement('a');
    a.download = `air-drawing-${Date.now()}.png`;
    a.href = off.toDataURL('image/png'); a.click();
  }

  function _pushUndo() {
    if (undoStack.length >= MAX_UNDO) undoStack.shift();
    undoStack.push({
      fg: fgCtx.getImageData(0, 0, fgCanvas.width, fgCanvas.height),
      bg: bgCtx.getImageData(0, 0, bgCanvas.width, bgCanvas.height),
    });
  }

  // ─────────────────────────────────────────────────────────────
  // PUBLIC API
  // ─────────────────────────────────────────────────────────────
  return {
    init,
    startDraw, draw, stopDraw,
    setErasing, getErasing,
    setColor, getColor,
    setBrushSize, getBrushSize,
    setBrushMode, getBrushMode,
    setScaleMode, getScaleMode, getLockAxis,
    setShapeCorrect, getShapeCorrect,
    setActiveLayer, getActiveLayer,
    clearCanvas, clearForeground, clearBackground,
    panCanvas, commitPan,
    startGrab, moveGrab, commitGrab, cancelGrab, isGrabbing,
    undo, saveImage,
    onShapeDetected,
  };

})();
