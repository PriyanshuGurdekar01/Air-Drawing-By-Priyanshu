/**
 * app.js — Gesture Dispatcher (Spec Edition)
 *
 * Gesture → Mode mapping (per spec):
 *  ☝️  MOVE   — Index finger only UP → move cursor, no drawing
 *  ✌️  DRAW   — Index + Middle UP & close → draw on canvas
 *  🤏  GRAB   — Pinch (ID4 ↔ ID8 < 40px) → pan/translate canvas
 *  🖐️  ERASE  — All 5 fingers open → erase (destination-out)
 *  ✊  IDLE   — Fist / no hand → stop all actions
 *  🔲  TOOLBAR — MOVE mode + cursor Y < toolbar height → hover UI
 */

// ── DOM refs ──────────────────────────────────────────────────────
const fingerCursor   = document.getElementById('finger-cursor');
const loadingOverlay = document.getElementById('loading-overlay');
const axisOverlay    = document.getElementById('axis-overlay');
const axisHLine      = document.getElementById('axis-h-line');
const axisVLine      = document.getElementById('axis-v-line');

// ── App state ─────────────────────────────────────────────────────
let currentMode = 'IDLE';
let _wasDrawing = false;

// GRAB / pan state
let _grabActive   = false;
let _grabStartX   = 0;
let _grabStartY   = 0;
let _grabHasObject = false;  // true when an object was successfully grabbed
let _panOffsetX   = 0;   // kept for compatibility (unused)
let _panOffsetY   = 0;

// ERASE gesture state
let _gestureErase = false;

// Gesture stabiliser — prevents flickering on borderline poses
// A gesture must be seen for N consecutive frames before switching
const GESTURE_DEBOUNCE_FRAMES = 3;
let _pendingGesture      = null;
let _pendingGestureCount = 0;
let _confirmedGesture    = 'IDLE';

// ── Bootstrap ─────────────────────────────────────────────────────
async function main() {
  CanvasManager.init();
  ToolbarManager.init();
  HandTracker.onResults(onHandResults);

  // Gesture guide toggle
  const guideToggle = document.getElementById('gesture-guide-toggle');
  const guidePanel  = document.getElementById('gesture-guide');
  const guideClose  = document.getElementById('gesture-guide-close');

  if (guideToggle && guidePanel) {
    guideToggle.addEventListener('click', () => {
      const open = guidePanel.classList.toggle('visible');
      guideToggle.classList.toggle('active', open);
      // Move toggle button up when panel is open
      guideToggle.style.bottom = open ? `${guidePanel.offsetHeight + 62}px` : '54px';
    });
  }
  if (guideClose && guidePanel) {
    guideClose.addEventListener('click', () => {
      guidePanel.classList.remove('visible');
      if (guideToggle) {
        guideToggle.classList.remove('active');
        guideToggle.style.bottom = '54px';
      }
    });
  }

  try {
    await HandTracker.init();
  } catch (err) {
    console.error('[App] Tracker init failed:', err);
    loadingOverlay.querySelector('p').textContent =
      '⚠️ Camera access denied. Please allow camera permissions and reload.';
    return;
  }

  loadingOverlay.classList.add('hidden');
}

// ─────────────────────────────────────────────────────────────────
// PER-FRAME HANDLER
// ─────────────────────────────────────────────────────────────────

// Status bar / FPS throttle — update UI only every 6 frames (~10fps)
// This avoids heavy DOM writes on every 30fps MediaPipe frame
let _uiThrottleCount = 0;
const UI_THROTTLE_FRAMES = 6;

function onHandResults(data) {

  if (!data.detected) {
    _handleNoHand();
    return;
  }

  const { gesture, indexTip, middleTip, thumbTip, wrist, palmCenter, pinchDist, fps } = data;

  // Throttle non-critical UI updates
  _uiThrottleCount++;
  const updateUI = (_uiThrottleCount % UI_THROTTLE_FRAMES === 0);
  if (updateUI) ToolbarManager.updateFps(fps);

  // ── Gesture debounce / stabiliser ─────────────────────────────
  // Prevents rapid flickering between gestures on borderline poses
  const stableGesture = _debounceGesture(gesture);

  // ── Cursor position ───────────────────────────────────────────
  // DRAW: index tip (ID8) — spec says draw from ID8 coordinates
  // ERASE: palm center (large eraser area)
  // GRAB: midpoint between thumb and index
  // Everything else: index tip
  let cursorX, cursorY;
  if (stableGesture === 'ERASE') {
    cursorX = palmCenter.x;
    cursorY = palmCenter.y;
  } else if (stableGesture === 'GRAB') {
    cursorX = (thumbTip.x + indexTip.x) / 2;
    cursorY = (thumbTip.y + indexTip.y) / 2;
  } else {
    // DRAW, MOVE, IDLE, TOOLBAR — all use index tip
    cursorX = indexTip.x;
    cursorY = indexTip.y;
  }

  // ── Toolbar zone check ────────────────────────────────────────
  // Only MOVE mode can enter toolbar (prevents accidental triggers)
  const inToolbar     = stableGesture === 'MOVE' && cursorY < ToolbarManager.getToolbarHeight();
  const effectiveMode = inToolbar ? 'TOOLBAR' : stableGesture;

  // ── Update cursor visual ──────────────────────────────────────
  _updateCursor(cursorX, cursorY, true, effectiveMode);

  // ── Mode transition cleanup ───────────────────────────────────
  if (effectiveMode !== currentMode) {
    _onModeChange(currentMode, effectiveMode);
  }
  currentMode = effectiveMode;
  document.body.dataset.mode = currentMode;

  // ── Dispatch to mode handler ──────────────────────────────────
  switch (currentMode) {

    case 'MOVE':
      // Pure cursor movement — no drawing
      _ensureEraserOff();
      CanvasManager.stopDraw();
      break;

    case 'DRAW':
      // Index + Middle up → draw from index tip (ID8) per spec
      _ensureEraserOff();
      _handleDraw(indexTip);
      break;

    case 'GRAB':
      // Pinch → pan canvas
      _ensureEraserOff();
      CanvasManager.stopDraw();
      _handleGrab(cursorX, cursorY);
      break;

    case 'ERASE':
      // All fingers open → erase at palm center
      _handleErase(palmCenter);
      break;

    case 'TOOLBAR':
      // MOVE mode inside toolbar zone → hover-select buttons
      CanvasManager.stopDraw();
      ToolbarManager.update(indexTip, 'TOOLBAR');
      break;

    case 'IDLE':
    default:
      _ensureEraserOff();
      CanvasManager.stopDraw();
      ToolbarManager.update(null, 'IDLE');
      break;
  }

  // ── Axis overlay (scale mode) ─────────────────────────────────
  _updateAxisOverlay(cursorX, cursorY);

  // ── Status bar & mode indicator — throttled to reduce DOM writes ──
  if (updateUI) {
    if (currentMode !== 'TOOLBAR') {
      ToolbarManager.update({ x: cursorX, y: cursorY }, currentMode);
    }
    _updateModeIndicator(currentMode, true);
  }
}

// ─────────────────────────────────────────────────────────────────
// GESTURE DEBOUNCE
// ─────────────────────────────────────────────────────────────────

/**
 * _debounceGesture — A gesture must appear for N consecutive frames
 * before it becomes the "confirmed" gesture. This prevents jitter
 * when the hand is between two poses.
 *
 * GRAB is confirmed immediately (1 frame) because pinch is very
 * intentional and needs instant response.
 */
function _debounceGesture(raw) {
  // GRAB is instant — no debounce needed
  if (raw === 'GRAB') {
    _pendingGesture      = null;
    _pendingGestureCount = 0;
    _confirmedGesture    = 'GRAB';
    return 'GRAB';
  }

  if (raw === _pendingGesture) {
    _pendingGestureCount++;
  } else {
    _pendingGesture      = raw;
    _pendingGestureCount = 1;
  }

  if (_pendingGestureCount >= GESTURE_DEBOUNCE_FRAMES) {
    _confirmedGesture = _pendingGesture;
  }

  return _confirmedGesture;
}

// ─────────────────────────────────────────────────────────────────
// MODE HANDLERS
// ─────────────────────────────────────────────────────────────────

/**
 * _handleDraw — Draws from index tip position.
 * Starts a new stroke on first frame, continues on subsequent frames.
 */
function _handleDraw(indexTip) {
  if (!_wasDrawing) {
    CanvasManager.startDraw(indexTip.x, indexTip.y);
    _wasDrawing = true;
  } else {
    CanvasManager.draw(indexTip.x, indexTip.y);
  }
}

/**
 * _handleGrab — Object grab & move via pinch gesture.
 * First frame: tries to grab drawn content near pinch point.
 * Subsequent frames: moves the grabbed object with the pinch.
 */
function _handleGrab(cursorX, cursorY) {
  if (!_grabActive) {
    // Pinch just started — try to grab an object at pinch point
    const grabbed = CanvasManager.startGrab(cursorX, cursorY);
    _grabActive    = true;
    _grabHasObject = grabbed;
    // Store start position in case nothing was grabbed (no-op drag)
    _grabStartX = cursorX;
    _grabStartY = cursorY;
  } else if (_grabHasObject) {
    // Object is being dragged — move it with the pinch
    CanvasManager.moveGrab(cursorX, cursorY);
  }
  // If _grabHasObject is false, do nothing — no object was grabbed
}

/**
 * _handleErase — Erases at palm center position.
 * Sets erasing mode on first frame, then draws (erases) each frame.
 */
function _handleErase(palmCenter) {
  if (!_gestureErase) {
    CanvasManager.setErasing(true);
    const eraseBtn = document.getElementById('btn-erase');
    if (eraseBtn) eraseBtn.classList.add('active');
    _gestureErase = true;
  }
  if (!_wasDrawing) {
    CanvasManager.startDraw(palmCenter.x, palmCenter.y);
    _wasDrawing = true;
  } else {
    CanvasManager.draw(palmCenter.x, palmCenter.y);
  }
}

// ─────────────────────────────────────────────────────────────────
// MODE TRANSITION CLEANUP
// ─────────────────────────────────────────────────────────────────

/**
 * _onModeChange — Called once when mode changes.
 * Cleans up state from the previous mode.
 */
function _onModeChange(from, to) {
  // Stop any active stroke when leaving drawing modes
  if (from === 'DRAW' || from === 'ERASE') {
    CanvasManager.stopDraw();
    _wasDrawing = false;
  }

  // Clean up eraser state
  if (from === 'ERASE') {
    CanvasManager.setErasing(false);
    _gestureErase = false;
    const eraseBtn = document.getElementById('btn-erase');
    if (eraseBtn) eraseBtn.classList.remove('active');
  }

  // Clean up grab/pan state
  if (from === 'GRAB') {
    _grabActive    = false;
    _grabHasObject = false;
    // Commit the grabbed object — paste it at final position
    CanvasManager.commitGrab();
  }

  // Reset drawing flag when entering non-drawing modes
  if (to !== 'DRAW' && to !== 'ERASE') {
    _wasDrawing = false;
  }
}

/**
 * _handleNoHand — Called when no hand is detected in the frame.
 * Resets all state to safe defaults.
 */
function _handleNoHand() {
  CanvasManager.stopDraw();
  _wasDrawing    = false;
  _gestureErase  = false;
  _grabActive    = false;
  _grabHasObject = false;
  CanvasManager.setErasing(false);
  CanvasManager.commitGrab();  // paste object if mid-grab when hand disappears

  const eraseBtn = document.getElementById('btn-erase');
  if (eraseBtn) eraseBtn.classList.remove('active');

  // Reset debouncer
  _pendingGesture      = null;
  _pendingGestureCount = 0;
  _confirmedGesture    = 'IDLE';
  currentMode          = 'IDLE';

  _updateCursor(0, 0, false, 'IDLE');
  _hideAxisOverlay();
  document.body.dataset.mode = 'IDLE';
  ToolbarManager.update(null, 'IDLE');
  ToolbarManager.updateFps(0);
  _updateModeIndicator('IDLE', false);
}

// ─────────────────────────────────────────────────────────────────
// CURSOR VISUAL
// ─────────────────────────────────────────────────────────────────

function _updateCursor(x, y, visible, mode) {
  if (!visible) {
    fingerCursor.style.display = 'none';
    return;
  }

  fingerCursor.style.display = 'block';
  fingerCursor.style.left    = `${x}px`;
  fingerCursor.style.top     = `${y}px`;

  // Size and shape per mode
  switch (mode) {
    case 'DRAW': {
      const sz = Math.max(CanvasManager.getBrushSize() * 1.5, 10);
      fingerCursor.style.width        = `${sz}px`;
      fingerCursor.style.height       = `${sz}px`;
      fingerCursor.style.borderRadius = '50%';
      break;
    }
    case 'ERASE': {
      const sz = Math.max(CanvasManager.getBrushSize() * 6, 60);
      fingerCursor.style.width        = `${sz}px`;
      fingerCursor.style.height       = `${sz}px`;
      fingerCursor.style.borderRadius = '50%';
      break;
    }
    case 'GRAB':
      fingerCursor.style.width        = '36px';
      fingerCursor.style.height       = '36px';
      fingerCursor.style.borderRadius = '50%';
      break;
    case 'TOOLBAR':
      fingerCursor.style.width        = '14px';
      fingerCursor.style.height       = '14px';
      fingerCursor.style.borderRadius = '50%';
      break;
    default:
      fingerCursor.style.width        = '18px';
      fingerCursor.style.height       = '18px';
      fingerCursor.style.borderRadius = '50%';
  }
}

// ─────────────────────────────────────────────────────────────────
// AXIS OVERLAY  (scale mode guide lines)
// ─────────────────────────────────────────────────────────────────

function _updateAxisOverlay(cursorX, cursorY) {
  const scaleActive = CanvasManager.getScaleMode();
  if (!scaleActive || !_wasDrawing) { _hideAxisOverlay(); return; }

  const axis = CanvasManager.getLockAxis();
  axisOverlay.classList.remove('hidden');

  if (axis === 'H') {
    axisHLine.style.display = 'block';
    axisHLine.style.top     = `${cursorY}px`;
    axisVLine.style.display = 'none';
  } else if (axis === 'V') {
    axisVLine.style.display = 'block';
    axisVLine.style.left    = `${cursorX}px`;
    axisHLine.style.display = 'none';
  } else {
    axisHLine.style.display = 'block';
    axisHLine.style.top     = `${cursorY}px`;
    axisVLine.style.display = 'block';
    axisVLine.style.left    = `${cursorX}px`;
  }
}

function _hideAxisOverlay() {
  axisOverlay.classList.add('hidden');
  axisHLine.style.display = 'none';
  axisVLine.style.display = 'none';
}

// ─────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────

function _ensureEraserOff() {
  if (_gestureErase) {
    CanvasManager.setErasing(false);
    _gestureErase = false;
  }
}

// ─────────────────────────────────────────────────────────────────
// LIVE MODE INDICATOR BADGE
// ─────────────────────────────────────────────────────────────────

const _modeLabels = {
  MOVE:    '☝️  MOVE',
  DRAW:    '✌️  DRAW',
  GRAB:    '🤏  GRAB',
  ERASE:   '🖐️  ERASE',
  TOOLBAR: '☝️  TOOLBAR',
  IDLE:    '✊  IDLE',
};

/**
 * _updateModeIndicator — Updates the top-left badge that shows
 * the current gesture mode in real time.
 * @param {string}  mode     — current mode string
 * @param {boolean} handSeen — true when a hand is detected
 */
function _updateModeIndicator(mode, handSeen) {
  const el    = document.getElementById('mode-indicator');
  const label = document.getElementById('mode-indicator-label');
  if (!el || !label) return;

  el.dataset.mode = mode;
  label.textContent = _modeLabels[mode] || mode;

  if (handSeen) {
    el.classList.add('visible');
  } else {
    // Hide after short delay so it doesn't flash on every missed frame
    el.classList.remove('visible');
  }
}

// ── Start ─────────────────────────────────────────────────────────
window.addEventListener('DOMContentLoaded', main);
