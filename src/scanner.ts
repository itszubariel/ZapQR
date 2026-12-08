import {
  prepareZXingModule,
  readBarcodes,
  type ReaderOptions,
} from "zxing-wasm/reader";
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

prepareZXingModule({ overrides: { locateFile: () => wasmUrl } });

const READER_OPTIONS: ReaderOptions = {
  formats: ["QRCode", "MicroQRCode", "RMQRCode"],
  tryHarder: true,
  tryRotate: true,
  tryInvert: true,
  tryDownscale: true,
  maxNumberOfSymbols: 1,
};
const MAX_FRAME_SIZE = 1440;
const SCAN_INTERVAL_MS = 80;

let scanned = false;
let cameraReady = false;
let readyTimeout: ReturnType<typeof setTimeout> | null = null;
let videoStream: MediaStream | null = null;
let videoEl: HTMLVideoElement | null = null;
let torchOn = false;
let zoomLevel = 1;
let minZoom = 1;
let maxZoom = 1;
let useCssZoom = false;
let pinchStartDist = 0;
let pinchStartZoom = 1;
let paused = false;
let loopRun = 0;
let frameCanvas: HTMLCanvasElement | null = null;
let fileScanning = false;

export function pauseScanner() {
  paused = true;
  scanned = false;
  loopRun++;
  videoEl?.pause();
}

export function resumeScanner() {
  paused = false;
  if (!videoEl || !cameraReady) return false;
  showOverlay(false);
  videoEl.play().catch(() => {});
  scanned = false;
  startScanLoop();
  return true;
}

export function stopScanner() {
  scanned = false;
  cameraReady = false;
  torchOn = false;
  zoomLevel = 1;
  loopRun++;
  if (readyTimeout) {
    clearTimeout(readyTimeout);
    readyTimeout = null;
  }
  videoStream?.getTracks().forEach((t) => t.stop());
  videoStream = null;
  videoEl = null;
}

export function initScanner(container: HTMLElement) {
  container.innerHTML = `
    <div id="scanner-screen">
      <div class="viewfinder-wrap" id="vf-wrap">
        <div id="qr-reader"></div>
        <div class="scanner-loading-overlay" id="scanner-overlay">
          <div class="scanner-spinner"></div>
        </div>
        <div class="viewfinder-overlay" id="vf-overlay">
          <div class="vf-corner tl"></div>
          <div class="vf-corner tr"></div>
          <div class="vf-corner bl"></div>
          <div class="vf-corner br"></div>
          <div class="scan-line" id="scan-line"></div>
          <div class="scan-ripple" id="scan-ripple">
            <div class="scan-ripple-ring"></div>
          </div>
        </div>
      </div>
      <div class="scanner-controls" id="scanner-controls">
        <button class="scanner-ctrl-btn" id="btn-zoom-out" aria-label="Zoom out">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="8"/>
            <line x1="21" y1="21" x2="16.65" y2="16.65"/>
            <line x1="8" y1="11" x2="14" y2="11"/>
          </svg>
        </button>
        <span class="zoom-label" id="zoom-label">1.0x</span>
        <button class="scanner-ctrl-btn" id="btn-zoom-in" aria-label="Zoom in">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="11" cy="11" r="8"/>
            <line x1="21" y1="21" x2="16.65" y2="16.65"/>
            <line x1="11" y1="8" x2="11" y2="14"/>
            <line x1="8" y1="11" x2="14" y2="11"/>
          </svg>
        </button>
        <button class="scanner-ctrl-btn" id="btn-torch" aria-label="Toggle flashlight">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" id="torch-icon">
            <path d="M9 18h6"/>
            <path d="M10 22h4"/>
            <path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/>
          </svg>
        </button>
      </div>
      <div class="scan-state" id="scan-state">Point camera at a QR code</div>
      <button class="scan-upload-btn" id="btn-upload" aria-label="Scan QR code from image">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="17 8 12 3 7 8"/>
          <line x1="12" y1="3" x2="12" y2="15"/>
        </svg>
        Upload Image
      </button>
      <input type="file" id="qr-file-input" accept="image/*" hidden />
      <div class="scan-footer">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="12" height="12">
          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/>
          <path d="M7 11V7a5 5 0 0 1 10 0v4"/>
        </svg>
        100% local. No data leaves your device.
      </div>
    </div>
  `;

  cameraReady = false;
  paused = false;
  scanned = false;
  setupUploadButton();
  startCamera().catch(showCameraError);
}

async function startCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: "environment",
      width: { ideal: 1920 },
      height: { ideal: 1080 },
    },
  });

  const video = document.createElement("video");
  video.muted = true;
  video.setAttribute("playsinline", "true");
  video.setAttribute("webkit-playsinline", "true");
  video.srcObject = stream;
  document.getElementById("qr-reader")!.appendChild(video);

  videoEl = video;
  videoStream = stream;
  enableContinuousFocus();
  detectZoomRange();
  setupTorchButton();
  setupZoomButtons();
  setupPinchZoom();

  video.addEventListener(
    "playing",
    () => {
      onCameraReady();
      if (paused) video.pause();
    },
    { once: true },
  );
  video.play().catch(() => {});

  readyTimeout = setTimeout(() => {
    if (!cameraReady) onCameraReady();
  }, 3000);

  if (!paused) startScanLoop();
}

function showCameraError() {
  showOverlay(false);
  const controls = document.getElementById("scanner-controls");
  if (controls) controls.style.display = "none";
  const wrap = document.getElementById("vf-wrap")!;
  wrap.innerHTML = `
    <div class="cam-error">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">
        <path d="M10.5 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3.5" />
        <path d="M15 3h5v5" />
        <path d="M10 14 3 7" />
      </svg>
      <div class="msg">No camera access</div>
      <div class="sub">Allow camera permissions in your browser or device settings, then reload.</div>
    </div>
  `;
  const state = document.getElementById("scan-state");
  if (state) state.style.display = "none";
}

function enableContinuousFocus() {
  const track = videoStream?.getVideoTracks()[0];
  const caps = track?.getCapabilities?.() as any;
  if (!caps?.focusMode?.includes("continuous")) return;
  track!
    .applyConstraints({ advanced: [{ focusMode: "continuous" } as any] })
    .catch(() => {});
}

async function startScanLoop() {
  const run = ++loopRun;
  const detector = getNativeDetector();
  while (run === loopRun) {
    if (!scanned && videoEl && videoEl.readyState >= 2) {
      const text = await decodeFrame(videoEl, detector);
      if (run !== loopRun) return;
      if (text && !scanned) {
        scanned = true;
        showScanModal(text);
        addToHistory(text, "scan");
      }
    }
    await new Promise((r) => setTimeout(r, SCAN_INTERVAL_MS));
  }
}

async function decodeFrame(
  video: HTMLVideoElement,
  detector: any,
): Promise<string | null> {
  const { videoWidth: w, videoHeight: h } = video;
  if (!w || !h) return null;
  const side = Math.min(w, h) / (useCssZoom ? zoomLevel : 1);
  const size = Math.min(MAX_FRAME_SIZE, Math.round(side));

  frameCanvas ??= document.createElement("canvas");
  if (frameCanvas.width !== size) {
    frameCanvas.width = frameCanvas.height = size;
  }
  const ctx = frameCanvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(
    video,
    (w - side) / 2,
    (h - side) / 2,
    side,
    side,
    0,
    0,
    size,
    size,
  );

  if (detector) {
    const viaNative = await tryNativeDecode(detector, frameCanvas);
    if (viaNative) return viaNative;
  }
  return tryDecode(ctx.getImageData(0, 0, size, size));
}

function onCameraReady() {
  if (cameraReady) return;
  cameraReady = true;
  if (readyTimeout) {
    clearTimeout(readyTimeout);
    readyTimeout = null;
  }
  showOverlay(false);
}

function showOverlay(visible: boolean) {
  const el = document.getElementById("scanner-overlay");
  if (!el) return;
  el.classList.toggle("hidden", !visible);
}

function detectZoomRange() {
  if (!videoStream) return;
  const track = videoStream.getVideoTracks()[0];
  if (!track) return;
  const caps = track.getCapabilities?.() as any;
  if (caps?.zoom && caps.zoom.max > 1) {
    minZoom = caps.zoom.min;
    maxZoom = caps.zoom.max;
    useCssZoom = false;
  } else {
    useCssZoom = true;
    minZoom = 1;
    maxZoom = 5;
  }
  zoomLevel = 1;
  updateZoomLabel();
}

function setZoom(value: number) {
  const clamped =
    Math.round(Math.min(maxZoom, Math.max(minZoom, value)) * 10) / 10;

  if (useCssZoom) {
    zoomLevel = clamped;
    if (videoEl) {
      videoEl.style.transform = `scale(${zoomLevel})`;
      videoEl.style.transformOrigin = "center center";
    }
  } else {
    if (!videoStream) return;
    const track = videoStream.getVideoTracks()[0];
    if (!track) return;
    zoomLevel = clamped;
    track
      .applyConstraints({ advanced: [{ zoom: zoomLevel } as any] })
      .catch(() => {});
  }
  updateZoomLabel();
}

function updateZoomLabel() {
  const label = document.getElementById("zoom-label");
  if (label) label.textContent = `${zoomLevel.toFixed(1)}x`;
}

function setupTorchButton() {
  const btn = document.getElementById("btn-torch");
  if (!btn) return;
  btn.addEventListener("click", toggleTorch);
}

async function toggleTorch() {
  if (!videoStream) return;
  const track = videoStream.getVideoTracks()[0];
  if (!track) return;
  const caps = track.getCapabilities?.() as any;
  if (!caps?.torch) return;
  torchOn = !torchOn;
  await track
    .applyConstraints({ advanced: [{ torch: torchOn } as any] })
    .catch(() => {});
  const icon = document.getElementById("torch-icon");
  const btn = document.getElementById("btn-torch");
  if (btn) btn.classList.toggle("active", torchOn);
  if (icon) {
    if (torchOn) {
      icon.innerHTML = `<path d="M13 2L3 14h9l-1 10 10-12h-9l1-10z"/>`;
    } else {
      icon.innerHTML = `
        <path d="M9 18h6"/>
        <path d="M10 22h4"/>
        <path d="M15.09 14c.18-.98.65-1.74 1.41-2.5A4.65 4.65 0 0 0 18 8 6 6 0 0 0 6 8c0 1 .23 2.23 1.5 3.5A4.61 4.61 0 0 1 8.91 14"/>
      `;
    }
  }
}

function setupZoomButtons() {
  const inBtn = document.getElementById("btn-zoom-in");
  const outBtn = document.getElementById("btn-zoom-out");
  if (inBtn) inBtn.addEventListener("click", () => setZoom(zoomLevel + 0.5));
  if (outBtn) outBtn.addEventListener("click", () => setZoom(zoomLevel - 0.5));
}

function setupPinchZoom() {
  const wrap = document.getElementById("vf-wrap");
  if (!wrap) return;

  wrap.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        pinchStartDist = getTouchDistance(e.touches);
        pinchStartZoom = zoomLevel;
      }
    },
    { passive: false },
  );

  wrap.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        const dist = getTouchDistance(e.touches);
        const scale = dist / pinchStartDist;
        setZoom(pinchStartZoom * scale);
      }
    },
    { passive: false },
  );
}

function getTouchDistance(touches: TouchList): number {
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.sqrt(dx * dx + dy * dy);
}

function setupUploadButton() {
  const btn = document.getElementById("btn-upload");
  const input = document.getElementById(
    "qr-file-input",
  ) as HTMLInputElement | null;
  if (!btn || !input) return;
  btn.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) return;
    handleFileScan(file);
    input.value = "";
  });
}

async function handleFileScan(file: File) {
  if (fileScanning) return;
  fileScanning = true;
  const state = document.getElementById("scan-state");
  if (state) state.textContent = "Decoding image…";
  try {
    const text = await decodeFromImage(file);
    scanned = true;
    showScanModal(text);
    addToHistory(text, "scan");
  } catch {
    showToast("No QR code found in that image");
  } finally {
    fileScanning = false;
    if (state) state.textContent = "Point camera at a QR code";
  }
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not load image"));
    };
    img.src = url;
  });
}

interface DecodePass {
  scale?: number;
  maxDim?: number;
  threshold?: number;
}

function renderVariant(
  img: HTMLImageElement,
  opts: DecodePass,
): ImageData | null {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) return null;
  let scale = opts.scale ?? 1;
  if (opts.maxDim) scale = Math.min(scale, opts.maxDim / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * scale));
  c.height = Math.max(1, Math.round(h * scale));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  const data = ctx.getImageData(0, 0, c.width, c.height);
  const t = opts.threshold;
  if (t == null) return data;
  const d = data.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    d[i] = d[i + 1] = d[i + 2] = v >= t ? 255 : 0;
  }
  return data;
}

async function tryDecode(source: Blob | ImageData): Promise<string | null> {
  try {
    const results = await readBarcodes(source, READER_OPTIONS);
    return results.find((r) => r.isValid && r.text)?.text ?? null;
  } catch (err) {
    console.warn("QR decode failed", err);
    return null;
  }
}

function getNativeDetector(): any | null {
  const BD = (window as any).BarcodeDetector;
  if (!BD) return null;
  try {
    return new BD({ formats: ["qr_code"] });
  } catch {
    return null;
  }
}

async function tryNativeDecode(
  detector: any,
  source: HTMLImageElement | HTMLCanvasElement,
): Promise<string | null> {
  try {
    const codes = await detector.detect(source);
    const hit = Array.prototype.find.call(codes, (c: any) => c.rawValue);
    if (hit) return hit.rawValue as string;
  } catch {
    /* fall through */
  }
  return null;
}

async function decodeFromImage(file: File): Promise<string> {
  const img = await loadImage(file);
  const detector = getNativeDetector();
  if (detector) {
    const viaNative = await tryNativeDecode(detector, img);
    if (viaNative) return viaNative;
  }

  const direct = await tryDecode(file);
  if (direct) return direct;

  const passes: DecodePass[] = [
    { maxDim: 1600 },
    { maxDim: 800 },
    { maxDim: 320 },
    { maxDim: 1600, threshold: 160 },
  ];
  if (Math.max(img.naturalWidth, img.naturalHeight) < 400) {
    passes.push({ scale: 3 });
  }

  for (const pass of passes) {
    const data = renderVariant(img, pass);
    if (!data) continue;
    const text = await tryDecode(data);
    if (text) return text;
  }
  throw new Error("No QR code found in image");
}

function getAction(text: string): { label: string; url: string } | null {
  const sms = text.match(/^smsto:([^:]*):?([\s\S]*)$/i);
  if (sms) {
    const body = sms[2] ? `?body=${encodeURIComponent(sms[2])}` : "";
    return { label: "Send SMS", url: `sms:${sms[1]}${body}` };
  }
  if (/^sms:/i.test(text)) return { label: "Send SMS", url: text };
  if (/^tel:/i.test(text)) return { label: "Call", url: text };
  if (/^mailto:/i.test(text)) return { label: "Write Email", url: text };
  return null;
}

function getWifiPassword(text: string): string | null {
  if (!/^wifi:/i.test(text)) return null;
  const field = text
    .slice(5)
    .match(/(?:\\.|[^\\;])+/g)
    ?.find((f) => f.startsWith("P:"));
  return field ? field.slice(2).replace(/\\(.)/g, "$1") || null : null;
}

function showScanModal(text: string) {
  const trimmedText = text.trim();
  const urlPattern = /^(https?:\/\/|www\.|[a-zA-Z0-9-]+\.[a-zA-Z]{2,})/i;
  const isUrl = urlPattern.test(trimmedText);

  let urlToOpen = trimmedText;
  if (isUrl && !/^https?:\/\//i.test(trimmedText)) {
    urlToOpen = "https://" + trimmedText;
  }

  const action = getAction(trimmedText);
  const wifiPassword = getWifiPassword(trimmedText);

  const screen = document.getElementById("scanner-screen");
  if (!screen) return;

  const overlay = document.createElement("div");
  overlay.className = "scan-modal-overlay";
  overlay.innerHTML = `
    <div class="scan-modal">
      <div class="scan-modal-header">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" width="18" height="18">
          <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
          <polyline points="22 4 12 14.01 9 11.01"/>
        </svg>
        Code Scanned
      </div>
      <div class="scan-modal-value">${escapeHtml(trimmedText)}</div>
      <div class="scan-modal-actions">
        ${
          isUrl
            ? `<button class="scan-modal-btn primary" id="modal-open">Open Link</button>`
            : ""
        }
        ${
          action
            ? `<button class="scan-modal-btn primary" id="modal-action">${action.label}</button>`
            : ""
        }
        ${
          wifiPassword
            ? `<button class="scan-modal-btn primary" id="modal-password">Copy Password</button>`
            : ""
        }
        <button class="scan-modal-btn" id="modal-copy">Copy</button>
        <button class="scan-modal-btn" id="modal-close">Close</button>
      </div>
    </div>
  `;

  screen.appendChild(overlay);
  requestAnimationFrame(() => overlay.classList.add("active"));

  const close = () => {
    overlay.classList.remove("active");
    setTimeout(() => {
      overlay.remove();
      scanned = false;
    }, 250);
  };

  document.getElementById("modal-close")!.onclick = close;
  overlay.onclick = (e) => {
    if (e.target === overlay) close();
  };

  document.getElementById("modal-copy")!.onclick = () => {
    navigator.clipboard.writeText(trimmedText);
    showToast("Copied to clipboard");
  };

  if (action) {
    document.getElementById("modal-action")!.onclick = () => {
      window.location.href = action.url;
    };
  }

  if (wifiPassword) {
    document.getElementById("modal-password")!.onclick = () => {
      navigator.clipboard.writeText(wifiPassword);
      showToast("Password copied");
    };
  }

  if (isUrl) {
    document.getElementById("modal-open")!.onclick = () => {
      window.open(urlToOpen, "_blank", "noopener");
    };
  }
}

function addToHistory(text: string, type: string) {
  const history = JSON.parse(
    localStorage.getItem("qr-history") || "[]",
  ) as Array<{
    text: string;
    time: number;
    type: string;
  }>;
  if (history.some((h) => h.text === text && h.type === type)) return;
  history.unshift({ text, time: Date.now(), type });
  if (history.length > 100) history.length = 100;
  localStorage.setItem("qr-history", JSON.stringify(history));
}

function escapeHtml(str: string): string {
  const d = document.createElement("div");
  d.textContent = str;
  return d.innerHTML;
}

function showToast(msg: string) {
  const t = document.createElement("div");
  t.className = "toast";
  t.textContent = msg;
  document.querySelector(".phone-screen")?.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}
