/**
 * tracker.js — Hand Gesture Engine (Spec Edition)
 * Uses MediaPipe Hands (21 Landmarks)
 *
 * ┌─────────────────────────────────────────────────────────────┐
 * │  GESTURE MAP                                                │
 * │  MOVE    — Index finger only UP (ID8 > ID6, ID12 < ID10)   │
 * │  DRAW    — Index + Middle both UP and close together        │
 * │  GRAB    — Pinch: ID4 ↔ ID8 distance < 40px               │
 * │  ERASE   — All 5 fingers fully open/extended               │
 * │  IDLE    — Fist / no hand detected                         │
 * └─────────────────────────────────────────────────────────────┘
 */

const HandTracker = (() => {

  // ── Private state ──────────────────────────────────────────────
  let handsModel = null;
  let camera     = null;
  let videoEl    = null;
  let landmarkCanvas, landmarkCtx;
  let _resultsCallback = null;
  let _lastFrameTime   = performance.now();
  let _fps             = 0;

  // ── MediaPipe Landmark IDs ─────────────────────────────────────
  const LM = {
    WRIST:       0,
    THUMB_CMC:   1, THUMB_MCP:  2, THUMB_IP:   3, THUMB_TIP:  4,
    INDEX_MCP:   5, INDEX_PIP:  6, INDEX_DIP:  7, INDEX_TIP:  8,
    MIDDLE_MCP:  9, MIDDLE_PIP: 10, MIDDLE_DIP: 11, MIDDLE_TIP: 12,
    RING_MCP:   13, RING_PIP:  14, RING_DIP:  15, RING_TIP:  16,
    PINKY_MCP:  17, PINKY_PIP: 18, PINKY_DIP: 19, PINKY_TIP: 20,
  };

  // Skeleton connections
  const CONNECTIONS = [
    [0,1],[1,2],[2,3],[3,4],
    [0,5],[5,6],[6,7],[7,8],
    [0,9],[9,10],[10,11],[11,12],
    [0,13],[13,14],[14,15],[15,16],
    [0,17],[17,18],[18,19],[19,20],
    [5,9],[9,13],[13,17],
  ];

  // Gesture → skeleton colour palette
  const GESTURE_COLORS = {
    MOVE:  { line: 'rgba(96,165,250,0.9)',   tip: '#60a5fa',  glow: '#3b82f6'  },
    DRAW:  { line: 'rgba(167,139,250,0.9)',  tip: '#a78bfa',  glow: '#8b5cf6'  },
    GRAB:  { line: 'rgba(34,197,94,0.9)',    tip: '#22c55e',  glow: '#16a34a'  },
    ERASE: { line: 'rgba(251,146,60,0.9)',   tip: '#fb923c',  glow: '#ea580c'  },
    IDLE:  { line: 'rgba(255,255,255,0.18)', tip: 'rgba(255,255,255,0.5)', glow: 'transparent' },
  };

  // ─────────────────────────────────────────────────────────────
  // INIT
  // ─────────────────────────────────────────────────────────────
  async function init() {
    videoEl        = document.getElementById('webcam');
    landmarkCanvas = document.getElementById('landmark-canvas');
    landmarkCtx    = landmarkCanvas.getContext('2d');

    _resizeLandmarkCanvas();
    window.addEventListener('resize', _resizeLandmarkCanvas);

    handsModel = new Hands({
      locateFile: (file) =>
        `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
    });

    handsModel.setOptions({
      maxNumHands:            1,
      modelComplexity:        0,   // 0 = lite model, faster on most devices
      minDetectionConfidence: 0.7,
      minTrackingConfidence:  0.7,
    });

    handsModel.onResults(_onMediaPipeResults);

    camera = new Camera(videoEl, {
      onFrame: async () => { await handsModel.send({ image: videoEl }); },
      width:  1280,
      height: 720,
    });

    await camera.start();
  }

  function _resizeLandmarkCanvas() {
    landmarkCanvas.width  = window.innerWidth;
    landmarkCanvas.height = window.innerHeight;
  }

  // ─────────────────────────────────────────────────────────────
  // FRAME HANDLER
  // ─────────────────────────────────────────────────────────────
  function _onMediaPipeResults(results) {
    const now = performance.now();
    _fps = Math.round(1000 / (now - _lastFrameTime));
    _lastFrameTime = now;

    const W = landmarkCanvas.width;
    const H = landmarkCanvas.height;
    landmarkCtx.clearRect(0, 0, W, H);

    if (!results.multiHandLandmarks || results.multiHandLandmarks.length === 0) {
      if (_resultsCallback) _resultsCallback({ detected: false, fps: _fps });
      return;
    }

    const rawLandmarks = results.multiHandLandmarks[0];

    // Mirror X to match CSS-flipped video feed
    const lms = rawLandmarks.map(lm => ({
      x: (1 - lm.x) * W,
      y: lm.y * H,
      z: lm.z,
    }));

    // Classify gesture using clean predicate functions
    const result = _classifyGesture(lms);

    _drawSkeleton(lms, result.gesture);

    if (_resultsCallback) {
      _resultsCallback({
        detected:  true,
        landmarks: lms,
        gesture:   result.gesture,
        pinchDist: result.pinchDist,
        indexTip:  lms[LM.INDEX_TIP],
        middleTip: lms[LM.MIDDLE_TIP],
        thumbTip:  lms[LM.THUMB_TIP],
        wrist:     lms[LM.WRIST],
        palmCenter: {
          x: (lms[LM.INDEX_MCP].x + lms[LM.PINKY_MCP].x) / 2,
          y: (lms[LM.INDEX_MCP].y + lms[LM.PINKY_MCP].y) / 2,
        },
        fps: _fps,
      });
    }
  }

  // ─────────────────────────────────────────────────────────────
  // GESTURE PREDICATES  (clean, decoupled, easy to debug)
  // ─────────────────────────────────────────────────────────────

  /** Euclidean distance between two pixel-space landmarks */
  function _dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  /**
   * isFingerUp — True when a finger tip is clearly above its PIP joint.
   * The 15px threshold prevents jitter on borderline poses.
   * @param {Array} lms  pixel-space landmarks
   * @param {number} tip  landmark index of finger tip
   * @param {number} pip  landmark index of PIP joint
   */
  function isFingerUp(lms, tip, pip) {
    return lms[tip].y < lms[pip].y - 15;
  }

  /**
   * isFingerCurled — True when tip is clearly BELOW its MCP (knuckle).
   * Used for strict fist / eraser detection.
   */
  function isFingerCurled(lms, tip, mcp) {
    return lms[tip].y > lms[mcp].y + 5;
  }

  /**
   * isMoveMode — ONLY index finger is UP.
   * Spec: ID8 above ID6, AND ID12 below ID10 (middle curled).
   * Ring and Pinky must also be curled.
   */
  function isMoveMode(lms) {
    const indexUp    = isFingerUp(lms, LM.INDEX_TIP,  LM.INDEX_PIP);
    const middleDown = !isFingerUp(lms, LM.MIDDLE_TIP, LM.MIDDLE_PIP);
    const ringDown   = !isFingerUp(lms, LM.RING_TIP,   LM.RING_PIP);
    const pinkyDown  = !isFingerUp(lms, LM.PINKY_TIP,  LM.PINKY_PIP);
    return indexUp && middleDown && ringDown && pinkyDown;
  }

  /**
   * isDrawMode — Index AND Middle fingers both UP and close together.
   * Spec: ID8 above ID6, ID12 above ID10.
   * Ring and Pinky must be curled.
   * The two tips must be within 80px of each other (side-by-side).
   */
  function isDrawMode(lms) {
    const indexUp  = isFingerUp(lms, LM.INDEX_TIP,  LM.INDEX_PIP);
    const middleUp = isFingerUp(lms, LM.MIDDLE_TIP, LM.MIDDLE_PIP);
    const ringDown = !isFingerUp(lms, LM.RING_TIP,  LM.RING_PIP);
    const pinkyDown = !isFingerUp(lms, LM.PINKY_TIP, LM.PINKY_PIP);
    if (!indexUp || !middleUp || !ringDown || !pinkyDown) return false;
    // Tips must be close together (side-by-side, not spread apart)
    const tipDist = _dist(lms[LM.INDEX_TIP], lms[LM.MIDDLE_TIP]);
    return tipDist < 80;
  }

  /**
   * isGrabMode — Pinch: Thumb tip (ID4) and Index tip (ID8) are close.
   * Spec: Euclidean distance < 40px.
   * Returns { active, dist } so app.js can use the distance value.
   */
  function isGrabMode(lms) {
    const d = _dist(lms[LM.THUMB_TIP], lms[LM.INDEX_TIP]);
    return { active: d < 40, dist: d };
  }

  /**
   * isEraseMode — ALL 5 fingers fully extended (open palm).
   * Spec: All finger tips extended away from their base joints.
   * Uses a strict check: all 4 fingers up + thumb spread out.
   */
  function isEraseMode(lms) {
    const indexUp  = isFingerUp(lms, LM.INDEX_TIP,  LM.INDEX_PIP);
    const middleUp = isFingerUp(lms, LM.MIDDLE_TIP, LM.MIDDLE_PIP);
    const ringUp   = isFingerUp(lms, LM.RING_TIP,   LM.RING_PIP);
    const pinkyUp  = isFingerUp(lms, LM.PINKY_TIP,  LM.PINKY_PIP);
    // Thumb: tip should be far from wrist (extended sideways)
    const thumbOut = _dist(lms[LM.THUMB_TIP], lms[LM.WRIST]) >
                     _dist(lms[LM.THUMB_MCP], lms[LM.WRIST]) * 1.1;
    return indexUp && middleUp && ringUp && pinkyUp && thumbOut;
  }

  /**
   * isIdleMode — Full fist: all finger tips below their MCP joints.
   */
  function isIdleMode(lms) {
    return isFingerCurled(lms, LM.INDEX_TIP,  LM.INDEX_MCP)
        && isFingerCurled(lms, LM.MIDDLE_TIP, LM.MIDDLE_MCP)
        && isFingerCurled(lms, LM.RING_TIP,   LM.RING_MCP)
        && isFingerCurled(lms, LM.PINKY_TIP,  LM.PINKY_MCP);
  }

  /**
   * _classifyGesture — Combines predicates with priority ordering.
   *
   * Priority (highest → lowest):
   *  1. GRAB   — pinch (overrides everything, very intentional)
   *  2. ERASE  — all 5 fingers open
   *  3. DRAW   — index + middle up, close together
   *  4. MOVE   — index only up
   *  5. IDLE   — fist or unrecognised
   */
  function _classifyGesture(lms) {
    const grab = isGrabMode(lms);
    if (grab.active)    return { gesture: 'GRAB',  pinchDist: grab.dist };
    if (isEraseMode(lms)) return { gesture: 'ERASE', pinchDist: 999 };
    if (isDrawMode(lms))  return { gesture: 'DRAW',  pinchDist: 999 };
    if (isMoveMode(lms))  return { gesture: 'MOVE',  pinchDist: 999 };
    return                       { gesture: 'IDLE',  pinchDist: 999 };
  }

  // ─────────────────────────────────────────────────────────────
  // SKELETON RENDERER
  // ─────────────────────────────────────────────────────────────

  function _drawSkeleton(lms, gesture) {
    const colors = GESTURE_COLORS[gesture] || GESTURE_COLORS.IDLE;

    // ── Connection lines ───────────────────────────────────────
    landmarkCtx.strokeStyle = colors.line;
    landmarkCtx.lineWidth   = 2.5;
    landmarkCtx.lineCap     = 'round';

    for (const [a, b] of CONNECTIONS) {
      landmarkCtx.beginPath();
      landmarkCtx.moveTo(lms[a].x, lms[a].y);
      landmarkCtx.lineTo(lms[b].x, lms[b].y);
      landmarkCtx.stroke();
    }

    // ── Landmark dots ──────────────────────────────────────────
    for (let i = 0; i < lms.length; i++) {
      const lm    = lms[i];
      const isTip = [4, 8, 12, 16, 20].includes(i);
      landmarkCtx.beginPath();
      landmarkCtx.arc(lm.x, lm.y, isTip ? 7 : 4, 0, Math.PI * 2);
      landmarkCtx.fillStyle   = isTip ? colors.tip : 'rgba(255,255,255,0.7)';
      landmarkCtx.fill();
      landmarkCtx.strokeStyle = 'rgba(0,0,0,0.4)';
      landmarkCtx.lineWidth   = 1;
      landmarkCtx.stroke();
    }

    // ── Gesture-specific overlays ──────────────────────────────
    _drawGestureOverlay(lms, gesture, colors);
  }

  function _drawGestureOverlay(lms, gesture, colors) {
    landmarkCtx.save();

    if (gesture === 'MOVE') {
      // Glowing ring around index tip
      const tip = lms[LM.INDEX_TIP];
      landmarkCtx.beginPath();
      landmarkCtx.arc(tip.x, tip.y, 16, 0, Math.PI * 2);
      landmarkCtx.strokeStyle = colors.tip;
      landmarkCtx.lineWidth   = 2.5;
      landmarkCtx.shadowColor = colors.glow;
      landmarkCtx.shadowBlur  = 12;
      landmarkCtx.stroke();

      // Mode label
      landmarkCtx.font      = 'bold 11px Inter, sans-serif';
      landmarkCtx.fillStyle = colors.tip;
      landmarkCtx.textAlign = 'center';
      landmarkCtx.shadowBlur = 6;
      landmarkCtx.fillText('MOVE', tip.x, tip.y - 24);
    }

    if (gesture === 'DRAW') {
      // Bright pulsing dot between index and middle tips
      const ix = lms[LM.INDEX_TIP].x, iy = lms[LM.INDEX_TIP].y;
      const mx = lms[LM.MIDDLE_TIP].x, my = lms[LM.MIDDLE_TIP].y;
      const cx = (ix + mx) / 2, cy = (iy + my) / 2;

      // Outer glow ring
      landmarkCtx.beginPath();
      landmarkCtx.arc(ix, iy, 14, 0, Math.PI * 2);
      landmarkCtx.strokeStyle = '#ffffff';
      landmarkCtx.lineWidth   = 2;
      landmarkCtx.shadowColor = colors.glow;
      landmarkCtx.shadowBlur  = 16;
      landmarkCtx.stroke();

      // Dashed line connecting the two drawing fingers
      landmarkCtx.beginPath();
      landmarkCtx.moveTo(ix, iy);
      landmarkCtx.lineTo(mx, my);
      landmarkCtx.strokeStyle = colors.tip;
      landmarkCtx.lineWidth   = 1.5;
      landmarkCtx.setLineDash([4, 3]);
      landmarkCtx.shadowBlur  = 0;
      landmarkCtx.stroke();
      landmarkCtx.setLineDash([]);

      // Mode label
      landmarkCtx.font      = 'bold 11px Inter, sans-serif';
      landmarkCtx.fillStyle = colors.tip;
      landmarkCtx.textAlign = 'center';
      landmarkCtx.shadowColor = colors.glow;
      landmarkCtx.shadowBlur  = 8;
      landmarkCtx.fillText('DRAW', cx, cy - 28);
    }

    if (gesture === 'GRAB') {
      // Line between thumb and index with pinch indicator
      const thumb = lms[LM.THUMB_TIP];
      const index = lms[LM.INDEX_TIP];
      const midX  = (thumb.x + index.x) / 2;
      const midY  = (thumb.y + index.y) / 2;
      const dist  = Math.round(_dist(thumb, index));

      landmarkCtx.beginPath();
      landmarkCtx.moveTo(thumb.x, thumb.y);
      landmarkCtx.lineTo(index.x, index.y);
      landmarkCtx.strokeStyle = colors.tip;
      landmarkCtx.lineWidth   = 2;
      landmarkCtx.setLineDash([5, 4]);
      landmarkCtx.stroke();
      landmarkCtx.setLineDash([]);

      // Pinch circle
      landmarkCtx.beginPath();
      landmarkCtx.arc(midX, midY, 18, 0, Math.PI * 2);
      landmarkCtx.fillStyle   = 'rgba(34,197,94,0.2)';
      landmarkCtx.shadowColor = colors.glow;
      landmarkCtx.shadowBlur  = 14;
      landmarkCtx.fill();
      landmarkCtx.strokeStyle = colors.tip;
      landmarkCtx.lineWidth   = 2;
      landmarkCtx.stroke();

      // Label
      landmarkCtx.font      = 'bold 11px Inter, sans-serif';
      landmarkCtx.fillStyle = colors.tip;
      landmarkCtx.textAlign = 'center';
      landmarkCtx.shadowBlur = 6;
      landmarkCtx.fillText('GRAB', midX, midY - 26);
      landmarkCtx.font      = '10px Inter, sans-serif';
      landmarkCtx.fillText(`${dist}px`, midX, midY + 30);
    }

    if (gesture === 'ERASE') {
      // Large eraser circle around palm center
      const palmX = (lms[LM.INDEX_MCP].x + lms[LM.PINKY_MCP].x) / 2;
      const palmY = (lms[LM.INDEX_MCP].y + lms[LM.PINKY_MCP].y) / 2;

      // Outer eraser zone
      landmarkCtx.beginPath();
      landmarkCtx.arc(palmX, palmY, 50, 0, Math.PI * 2);
      landmarkCtx.fillStyle   = 'rgba(251,146,60,0.08)';
      landmarkCtx.fill();
      landmarkCtx.strokeStyle = '#fb923c';
      landmarkCtx.lineWidth   = 2.5;
      landmarkCtx.shadowColor = '#ea580c';
      landmarkCtx.shadowBlur  = 16;
      landmarkCtx.stroke();

      // Highlight all 5 fingertips
      for (const tipId of [LM.THUMB_TIP, LM.INDEX_TIP, LM.MIDDLE_TIP, LM.RING_TIP, LM.PINKY_TIP]) {
        landmarkCtx.beginPath();
        landmarkCtx.arc(lms[tipId].x, lms[tipId].y, 9, 0, Math.PI * 2);
        landmarkCtx.fillStyle = 'rgba(251,146,60,0.35)';
        landmarkCtx.fill();
        landmarkCtx.strokeStyle = '#fb923c';
        landmarkCtx.lineWidth   = 2;
        landmarkCtx.shadowBlur  = 8;
        landmarkCtx.stroke();
      }

      // Label
      landmarkCtx.font      = 'bold 13px Inter, sans-serif';
      landmarkCtx.fillStyle = '#fb923c';
      landmarkCtx.textAlign = 'center';
      landmarkCtx.shadowBlur = 10;
      landmarkCtx.fillText('ERASER', palmX, palmY + 68);
    }

    if (gesture === 'IDLE') {
      // Subtle fist indicator
      const wrist = lms[LM.WRIST];
      landmarkCtx.font      = '11px Inter, sans-serif';
      landmarkCtx.fillStyle = 'rgba(255,255,255,0.35)';
      landmarkCtx.textAlign = 'center';
      landmarkCtx.fillText('IDLE', wrist.x, wrist.y + 40);
    }

    landmarkCtx.restore();
  }

  // ─────────────────────────────────────────────────────────────
  // PINCH → BRUSH SIZE MAPPING  (kept for compatibility)
  // ─────────────────────────────────────────────────────────────
  function _pinchDistToBrushSize(dist) {
    const MIN_DIST = 5,  MAX_DIST = 38;
    const MIN_SIZE = 2,  MAX_SIZE = 30;
    const clamped = Math.max(MIN_DIST, Math.min(MAX_DIST, dist));
    const t = (clamped - MIN_DIST) / (MAX_DIST - MIN_DIST);
    return Math.round(MIN_SIZE + t * (MAX_SIZE - MIN_SIZE));
  }

  // ─────────────────────────────────────────────────────────────
  // PUBLIC API
  // ─────────────────────────────────────────────────────────────
  function onResults(cb) { _resultsCallback = cb; }

  return {
    init,
    onResults,
    LM,
    // Expose predicates for external use / testing
    isFingerUp,
    isFingerCurled,
    isMoveMode,
    isDrawMode,
    isGrabMode,
    isEraseMode,
    isIdleMode,
    _pinchDistToBrushSize,
  };

})();
