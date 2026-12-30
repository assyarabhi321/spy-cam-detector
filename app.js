// ================================================================
// LensGuard - Étapes 2, 3 & 4 : Caméra, IR, Lentille & Magnétomètre
// ================================================================

const video = document.getElementById("camera-feed");
const canvas = document.getElementById("vision-canvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });

const statusBadge = document.getElementById("status-badge");
const magPanel = document.getElementById("magnetometer-panel");
const btnTorch = document.getElementById("btn-torch");
const navButtons = document.querySelectorAll(".nav-btn");

// Éléments Magnétomètre
const magGauge = document.getElementById("mag-gauge");
const magValueEl = document.getElementById("mag-value");
const magSourceEl = document.getElementById("mag-source");
const thresholdSlider = document.getElementById("threshold-slider");
const thresholdDisplay = document.getElementById("threshold-display");
const btnSimToggle = document.getElementById("btn-sim-toggle");
const simSlider = document.getElementById("sim-slider");

let currentMode = "lens"; // "lens" | "ir" | "mag"
let stream = null;
let videoTrack = null;
let torchOn = false;
let animationId = null;

// Variables Magnétomètre
let magSensor = null;
let magThreshold = 80;
let simMode = false;
let simInterval = null;
let lastBeepTime = 0;
let audioCtx = null;

// ---------- CAMÉRA ----------
async function startCamera() {
  if (stream) return;

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });

    videoTrack = stream.getVideoTracks()[0];
    video.srcObject = stream;
    await video.play();

    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;

    setStatus("RAS", false);
    renderLoop();
  } catch (err) {
    console.error("Erreur caméra :", err);
    setStatus("Caméra bloquée", true);
  }
}

async function toggleTorch() {
  if (!videoTrack) return;
  const capabilities = videoTrack.getCapabilities ? videoTrack.getCapabilities() : {};
  if (!capabilities.torch) {
    btnTorch.textContent = "Torche : Non supportée";
    return;
  }

  torchOn = !torchOn;
  try {
    await videoTrack.applyConstraints({ advanced: [{ torch: torchOn }] });
    btnTorch.textContent = torchOn ? "Torche : ON" : "Torche : OFF";
  } catch (err) {
    btnTorch.textContent = "Torche : Erreur";
    torchOn = false;
  }
}

btnTorch.addEventListener("click", toggleTorch);

function stopLoop() {
  if (animationId) {
    cancelAnimationFrame(animationId);
    animationId = null;
  }
}

function setStatus(text, isAlert) {
  statusBadge.textContent = text;
  statusBadge.classList.toggle("status-alert", isAlert);
  statusBadge.classList.toggle("status-ok", !isAlert);
}

// ---------- RENDU VIDÉO ----------
function renderLoop() {
  if (currentMode === "mag") return;

  if (video.readyState === video.HAVE_ENOUGH_DATA) {
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    if (currentMode === "ir") {
      applyInfraredFilter();
    } else if (currentMode === "lens") {
      detectLensGlint();
    }
  }

  animationId = requestAnimationFrame(renderLoop);
}

function applyInfraredFilter() {
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = frame.data;

  for (let i = 0; i < data.length; i += 4) {
    let lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    lum = (lum - 128) * 1.9 + 128;
    lum = Math.max(0, Math.min(255, lum));

    if (lum > 220) {
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
    } else {
      data[i] = lum * 0.2;
      data[i + 1] = lum;
      data[i + 2] = lum * 0.35;
    }
  }
  ctx.putImageData(frame, 0, 0);
}

function detectLensGlint() {
  const w = canvas.width;
  const h = canvas.height;
  const frame = ctx.getImageData(0, 0, w, h);
  const data = frame.data;

  const brightPoints = [];
  const step = 4;

  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const idx = (y * w + x) * 4;
      if (data[idx] > 240 && data[idx + 1] > 240 && data[idx + 2] > 240) {
        brightPoints.push({ x, y });
      }
    }
  }

  for (let i = 0; i < data.length; i += 4) {
    const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (lum > 235) {
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
    } else {
      data[i] = Math.min(255, lum * 1.2);
      data[i + 1] = lum * 0.25;
      data[i + 2] = lum * 0.25;
    }
  }
  ctx.putImageData(frame, 0, 0);

  const clusters = [];
  const maxDist = 24;
  for (const pt of brightPoints) {
    let added = false;
    for (const c of clusters) {
      const dx = pt.x - c.x;
      const dy = pt.y - c.y;
      if (dx * dx + dy * dy < maxDist * maxDist) {
        c.count++;
        added = true;
        break;
      }
    }
    if (!added && clusters.length < 15) {
      clusters.push({ x: pt.x, y: pt.y, count: 1 });
    }
  }

  const suspects = clusters.filter((c) => c.count >= 2 && c.count <= 45);

  if (suspects.length > 0) {
    setStatus("Anomalie détectée", true);
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 3;
    for (const s of suspects) {
      ctx.beginPath();
      ctx.arc(s.x, s.y, 18, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else {
    setStatus("RAS", false);
  }
}

// ---------- MAGNÉTOMÈTRE (ÉTAPE 4) ----------
function playAlertFeedback() {
  const now = Date.now();
  if (now - lastBeepTime < 600) return; // Eviter le spam sonore
  lastBeepTime = now;

  // Vibration (mobile compatible)
  if (navigator.vibrate) {
    navigator.vibrate(120);
  }

  // Bip sonore via Web Audio API
  try {
    if (!audioCtx) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + 0.12);
  } catch (e) {
    // Audio bloqué tant que l'utilisateur n'a pas cliqué
  }
}

function updateMagUI(value, sourceText) {
  magValueEl.innerHTML = `${value.toFixed(1)} <small>µT</small>`;
  magSourceEl.textContent = sourceText;

  const isAlert = value >= magThreshold;
  magGauge.classList.toggle("alert", isAlert);
  if (isAlert) {
    setStatus("Pic magnétique !", true);
    playAlertFeedback();
  } else {
    setStatus("RAS", false);
  }
}

function startMagnetometer() {
  stopMagnetometer();

  if (simMode) {
    magSourceEl.textContent = "Mode Simulation actif";
    simSlider.classList.remove("hidden");
    simInterval = setInterval(() => {
      const base = parseFloat(simSlider.value);
      const noise = (Math.random() - 0.5) * 4;
      updateMagUI(Math.max(0, base + noise), "Simulation (curseur)");
    }, 150);
    return;
  }

  simSlider.classList.add("hidden");

  if ("Magnetometer" in window) {
    try {
      magSensor = new Magnetometer({ frequency: 10 });
      magSensor.addEventListener("reading", () => {
        const { x, y, z } = magSensor;
        const total = Math.sqrt(x * x + y * y + z * z);
        updateMagUI(total, "Capteur réel");
      });
      magSensor.addEventListener("error", () => {
        magSourceEl.textContent = "Capteur bloqué — active la simulation";
      });
      magSensor.start();
      return;
    } catch (err) {
      console.warn("Magnetometer indisponible :", err);
    }
  }

  // Fallback automatique (PC ou iOS Safari)
  magSourceEl.textContent = "Non disponible — clique sur Simulation";
}

function stopMagnetometer() {
  if (magSensor) {
    try {
      magSensor.stop();
    } catch (e) {}
    magSensor = null;
  }
  if (simInterval) {
    clearInterval(simInterval);
    simInterval = null;
  }
}

thresholdSlider.addEventListener("input", () => {
  magThreshold = parseInt(thresholdSlider.value, 10);
  thresholdDisplay.textContent = magThreshold;
});

btnSimToggle.addEventListener("click", () => {
  simMode = !simMode;
  btnSimToggle.textContent = simMode ? "Arrêter simulation" : "Activer simulation";
  if (currentMode === "mag") {
    startMagnetometer();
  }
});

// ---------- CHANGEMENT DE MODE ----------
function switchMode(mode) {
  currentMode = mode;

  navButtons.forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === mode);
  });

  if (mode === "mag") {
    magPanel.classList.remove("hidden");
    btnTorch.classList.add("hidden");
    stopLoop();
    setStatus("Mode Magnétique", false);
    startMagnetometer();
  } else {
    magPanel.classList.add("hidden");
    stopMagnetometer();
    if (mode === "lens") {
      btnTorch.classList.remove("hidden");
    } else {
      btnTorch.classList.add("hidden");
    }
    startCamera().then(() => {
      stopLoop();
      renderLoop();
    });
  }
}

navButtons.forEach((btn) => {
  btn.addEventListener("click", () => switchMode(btn.dataset.mode));
});

// Démarrage initial
switchMode("lens");
