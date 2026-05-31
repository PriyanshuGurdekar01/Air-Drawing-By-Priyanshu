/**
 * toolbar.js — Air-Hover Toolbar (Professional Edition)
 * Handles: hover-select, progress rings, toast notifications,
 * all actions (brush modes, layers, shape-correct, scale mode)
 */

const ToolbarManager = (() => {

  const HOVER_FRAMES_REQUIRED = 20;
  const RING_CIRCUMFERENCE    = 113.1;
  const TOOLBAR_HEIGHT        = 80;   // spec: y < 80px triggers toolbar zone

  let _currentHoverBtn = null;
  let _hoverFrameCount = 0;
  let _cooldownActive  = false;
  let _cooldownTimer   = null;

  let _statusMode, _statusBrush, _statusLayer, _statusSize, _colorSwatch;
  let _toastTimer = null;

  // ── Init ───────────────────────────────────────────────────────
  function init() {
    _statusMode  = document.getElementById('status-mode');
    _statusBrush = document.getElementById('status-brush');
    _statusLayer = document.getElementById('status-layer');
    _statusSize  = document.getElementById('status-size');
    _colorSwatch = document.getElementById('color-swatch');

    // Default active states
    _setActiveButton('btn-color-red',    'color-btn');
    _setActiveButton('btn-size-md',      'size-btn');
    _setActiveButton('btn-mode-solid',   'brush-mode-btn');
    _setActiveButton('btn-layer-fg',     'layer-btn');

    // Shape correct ON by default
    document.getElementById('btn-shape').classList.add('active');

    // Mouse click fallback for all buttons
    document.querySelectorAll('.tool-btn').forEach(btn => {
      btn.addEventListener('click', () => _executeAction(btn.dataset.action));
    });

    // Keyboard shortcut: Ctrl+Z for undo
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
        e.preventDefault();
        _executeAction('undo');
      }
    });

    // Wire shape-detected callback → show toast with shape name
    CanvasManager.onShapeDetected((shapeName) => {
      _showToast(`✨ ${shapeName} detected!`, 'shape');
    });

    // Inject layer badge
    const badge = document.createElement('div');
    badge.id = 'layer-badge';
    badge.textContent = 'Layer: FG';
    document.getElementById('stage').appendChild(badge);

    // Update color swatch on init
    _updateStatusBar(null);
  }

  // ── Toast Notification ─────────────────────────────────────────
  function _showToast(message, type) {
    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = message;
    // Remove all type classes first
    toast.classList.remove('toast-shape', 'toast-action');
    if (type === 'shape') toast.classList.add('toast-shape');
    else                  toast.classList.add('toast-action');
    toast.classList.add('show');
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => toast.classList.remove('show'), 2000);
  }

  // ── Hover Update ───────────────────────────────────────────────
  function update(indexTip, mode) {
    _updateStatusBar(mode);

    if (mode !== 'TOOLBAR' || !indexTip || _cooldownActive) {
      _resetHover();
      return;
    }

    const hoveredBtn = _getButtonAtPoint(indexTip.x, indexTip.y);
    if (!hoveredBtn) { _resetHover(); return; }

    if (hoveredBtn !== _currentHoverBtn) {
      _resetHover();
      _currentHoverBtn = hoveredBtn;
    }

    _hoverFrameCount++;
    _updateRing(_currentHoverBtn, _hoverFrameCount / HOVER_FRAMES_REQUIRED);

    if (_hoverFrameCount >= HOVER_FRAMES_REQUIRED) {
      _triggerButton(_currentHoverBtn);
    }
  }

  function _getButtonAtPoint(x, y) {
    for (const btn of document.querySelectorAll('.tool-btn')) {
      const r = btn.getBoundingClientRect();
      const p = 8;
      if (x >= r.left - p && x <= r.right + p && y >= r.top - p && y <= r.bottom + p) {
        return btn;
      }
    }
    return null;
  }

  // ── Progress Ring ──────────────────────────────────────────────
  function _updateRing(btn, progress) {
    const ring = btn.querySelector('.ring-fill');
    if (!ring) return;
    ring.style.strokeDashoffset = RING_CIRCUMFERENCE * (1 - Math.min(progress, 1));
  }
  function _clearRing(btn) {
    if (!btn) return;
    const ring = btn.querySelector('.ring-fill');
    if (ring) ring.style.strokeDashoffset = RING_CIRCUMFERENCE;
  }

  // ── Trigger ────────────────────────────────────────────────────
  function _triggerButton(btn) {
    _executeAction(btn.dataset.action);
    btn.style.transform = 'scale(1.2) translateY(-2px)';
    setTimeout(() => { btn.style.transform = ''; }, 200);
    _cooldownActive = true;
    _resetHover();
    clearTimeout(_cooldownTimer);
    _cooldownTimer = setTimeout(() => { _cooldownActive = false; }, 800);
  }

  // ── Action Dispatcher ──────────────────────────────────────────
  function _executeAction(action) {
    switch (action) {

      // ── Colors ────────────────────────────────────────────────
      case 'color-red':    _setColor('#ef4444', 'btn-color-red',    'Red');    break;
      case 'color-blue':   _setColor('#3b82f6', 'btn-color-blue',   'Blue');   break;
      case 'color-green':  _setColor('#22c55e', 'btn-color-green',  'Green');  break;
      case 'color-yellow': _setColor('#eab308', 'btn-color-yellow', 'Yellow'); break;
      case 'color-white':  _setColor('#ffffff', 'btn-color-white',  'White');  break;
      case 'color-purple': _setColor('#a855f7', 'btn-color-purple', 'Purple'); break;
      case 'color-orange': _setColor('#f97316', 'btn-color-orange', 'Orange'); break;

      // ── Brush Sizes ───────────────────────────────────────────
      case 'size-sm':
        CanvasManager.setBrushSize(3);
        _setActiveButton('btn-size-sm', 'size-btn');
        _showToast('Brush: Small (3px)');
        break;
      case 'size-md':
        CanvasManager.setBrushSize(6);
        _setActiveButton('btn-size-md', 'size-btn');
        _showToast('Brush: Medium (6px)');
        break;
      case 'size-lg':
        CanvasManager.setBrushSize(14);
        _setActiveButton('btn-size-lg', 'size-btn');
        _showToast('Brush: Large (14px)');
        break;

      // ── Brush Modes ───────────────────────────────────────────
      case 'mode-solid':
        CanvasManager.setBrushMode('solid');
        _setActiveButton('btn-mode-solid', 'brush-mode-btn');
        document.body.dataset.brush = 'solid';
        _showToast('✏️ Solid Brush');
        break;
      case 'mode-neon':
        CanvasManager.setBrushMode('neon');
        _setActiveButton('btn-mode-neon', 'brush-mode-btn');
        document.body.dataset.brush = 'neon';
        _showToast('💡 Neon Glow');
        break;
      case 'mode-rainbow':
        CanvasManager.setBrushMode('rainbow');
        _setActiveButton('btn-mode-rainbow', 'brush-mode-btn');
        document.body.dataset.brush = 'rainbow';
        _showToast('🌈 Rainbow');
        break;
      case 'mode-spray':
        CanvasManager.setBrushMode('spray');
        _setActiveButton('btn-mode-spray', 'brush-mode-btn');
        document.body.dataset.brush = 'spray';
        _showToast('🎨 Spray Paint');
        break;

      // ── Layers ────────────────────────────────────────────────
      case 'layer-fg':
        CanvasManager.setActiveLayer('fg');
        _setActiveButton('btn-layer-fg', 'layer-btn');
        _updateLayerBadge('FG');
        _showToast('Layer: Foreground');
        break;
      case 'layer-bg':
        CanvasManager.setActiveLayer('bg');
        _setActiveButton('btn-layer-bg', 'layer-btn');
        _updateLayerBadge('BG');
        _showToast('Layer: Background');
        break;
      case 'clear-fg':
        CanvasManager.clearForeground();
        _showToast('Foreground cleared');
        break;

      // ── Feature Toggles ───────────────────────────────────────
      case 'toggle-shape': {
        const newState = !CanvasManager.getShapeCorrect();
        CanvasManager.setShapeCorrect(newState);
        document.getElementById('btn-shape').classList.toggle('active', newState);
        _showToast(newState ? '🔷 Shape Correction ON' : '🔷 Shape Correction OFF');
        break;
      }
      case 'toggle-scale': {
        const newState = !CanvasManager.getScaleMode();
        CanvasManager.setScaleMode(newState);
        document.getElementById('btn-scale').classList.toggle('active', newState);
        _showToast(newState ? '📐 Scale Mode ON' : '📐 Scale Mode OFF');
        break;
      }

      // ── Eraser — FIXED: properly toggles and shows state ──────
      case 'erase': {
        const nowErasing = !CanvasManager.getErasing();
        CanvasManager.setErasing(nowErasing);
        document.getElementById('btn-erase').classList.toggle('active', nowErasing);
        _showToast(nowErasing ? '🧹 Eraser ON' : '🧹 Eraser OFF');
        break;
      }

      // ── Standard Actions ──────────────────────────────────────
      case 'undo':
        CanvasManager.undo();
        _showToast('↩️ Undo');
        break;
      case 'clear':
        CanvasManager.clearCanvas();
        _showToast('🗑️ Canvas cleared');
        break;
      case 'save':
        CanvasManager.saveImage();
        _showToast('💾 Image saved!');
        break;

      default: console.warn('[Toolbar] Unknown action:', action);
    }

    _updateStatusBar(null);
  }

  // ── Status Bar ─────────────────────────────────────────────────
  function _updateStatusBar(mode) {
    if (mode !== null && _statusMode) {
      const labels = {
        DRAW:    '✌️ DRAW',
        ERASE:   '🖐️ ERASE',
        MOVE:    '☝️ MOVE',
        GRAB:    '🤏 GRAB',
        TOOLBAR: '☝️ TOOLBAR',
        IDLE:    '✊ IDLE',
      };
      _statusMode.innerHTML = `Mode: <strong>${labels[mode] || mode}</strong>`;
    }

    if (_statusBrush) {
      const modeNames = { solid: 'Solid', neon: 'Neon', rainbow: 'Rainbow', spray: 'Spray' };
      const erasing = CanvasManager.getErasing();
      _statusBrush.innerHTML = erasing
        ? `Brush: <strong style="color:#fb923c;">Eraser</strong>`
        : `Brush: <strong>${modeNames[CanvasManager.getBrushMode()] || '—'}</strong>`;
    }

    if (_statusLayer) {
      _statusLayer.innerHTML = `Layer: <strong>${CanvasManager.getActiveLayer().toUpperCase()}</strong>`;
    }

    if (_statusSize) {
      _statusSize.innerHTML = `Size: <strong>${CanvasManager.getBrushSize()}px</strong>`;
    }

    if (_colorSwatch) {
      const erasing = CanvasManager.getErasing();
      _colorSwatch.style.background = erasing ? 'transparent' : CanvasManager.getColor();
      _colorSwatch.style.border     = erasing ? '1.5px dashed #fb923c' : '1.5px solid rgba(255,255,255,0.4)';
      _colorSwatch.style.boxShadow  = erasing ? 'none' : `0 0 6px ${CanvasManager.getColor()}`;
    }

    // Axis lock indicator
    const axisEl    = document.getElementById('status-axis');
    const axisLabel = document.getElementById('axis-label');
    if (axisEl && axisLabel) {
      const axis = CanvasManager.getLockAxis();
      if (CanvasManager.getScaleMode() && axis) {
        axisEl.style.display = 'inline';
        axisLabel.textContent = axis === 'H' ? '↔ Horizontal' : '↕ Vertical';
      } else if (CanvasManager.getScaleMode()) {
        axisEl.style.display = 'inline';
        axisLabel.textContent = 'Auto';
      } else {
        axisEl.style.display = 'none';
      }
    }
  }

  function updateFps(fps) {
    const el = document.getElementById('status-fps');
    if (el) el.innerHTML = `FPS: <strong>${fps > 0 ? fps : '--'}</strong>`;
  }

  // ── Helpers ────────────────────────────────────────────────────
  function _resetHover() {
    _clearRing(_currentHoverBtn);
    _currentHoverBtn = null;
    _hoverFrameCount = 0;
  }

  function _setColor(hex, btnId, name) {
    CanvasManager.setColor(hex);
    CanvasManager.setErasing(false);
    document.getElementById('btn-erase').classList.remove('active');
    _setActiveButton(btnId, 'color-btn');
    if (name) _showToast(`Color: ${name}`);
  }

  function _setActiveButton(btnId, groupClass) {
    if (groupClass) {
      document.querySelectorAll(`.${groupClass}`).forEach(b => b.classList.remove('active'));
    }
    const btn = document.getElementById(btnId);
    if (btn) btn.classList.add('active');
  }

  function _updateLayerBadge(label) {
    const badge = document.getElementById('layer-badge');
    if (badge) badge.textContent = `Layer: ${label}`;
  }

  function getToolbarHeight() { return TOOLBAR_HEIGHT; }

  // ── Public API ─────────────────────────────────────────────────
  return { init, update, updateFps, getToolbarHeight };

})();
