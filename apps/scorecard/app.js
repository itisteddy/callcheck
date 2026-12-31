const themeToggle = document.getElementById("themeToggle");
const presetGrid = document.getElementById("presetGrid");
const callList = document.getElementById("callList");
const eventStream = document.getElementById("eventStream");
const timeline = document.getElementById("timeline");
const callMeta = document.getElementById("callMeta");
const scorecardBody = document.getElementById("scorecardBody");
const headlineBody = document.getElementById("headlineBody");
const scorecardBadge = document.getElementById("scorecardBadge");
const scorecardNote = document.getElementById("scorecardNote");
const patienceCurve = document.getElementById("patienceCurve");
const detectorMetrics = document.getElementById("detectorMetrics");
const refreshCalls = document.getElementById("refreshCalls");
const jsonlUpload = document.getElementById("jsonlUpload");
const downloadTrace = document.getElementById("downloadTrace");
const twimlSnippet = document.getElementById("twimlSnippet");
const nodeHelper = document.getElementById("nodeHelper");
const pythonHelper = document.getElementById("pythonHelper");

const storedTheme = localStorage.getItem("callcheck-theme");
if (storedTheme === "light" || storedTheme === "dark") {
  document.documentElement.dataset.theme = storedTheme;
}
syncThemeLabel();

themeToggle?.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("callcheck-theme", next);
  syncThemeLabel();
});

function syncThemeLabel() {
  if (!themeToggle) return;
  themeToggle.textContent =
    document.documentElement.dataset.theme === "dark" ? "Light mode" : "Dark mode";
}

const STATIC_BUILD = window.CALLCHECK_STATIC === true;

async function fetchFirst(paths) {
  const ordered = STATIC_BUILD ? paths.filter((path) => !path.startsWith("/api/")) : paths;
  for (const path of ordered) {
    try {
      const response = await fetch(path);
      if (response.ok) return response;
    } catch {
      // Try the next candidate.
    }
  }
  throw new Error(`Unable to load ${paths.join(" or ")}`);
}

function settingList(settings) {
  if (!settings) return "";
  return Object.entries(settings)
    .map(([key, value]) => `<dt>${key}</dt><dd>${String(value)}</dd>`)
    .join("");
}

async function loadPresets() {
  const response = await fetchFirst(["/api/presets", "./data/presets.json"]);
  const data = await response.json();
  const presets = data.presets || data;
  presetGrid.innerHTML = Object.values(presets)
    .map((preset) => {
      const target = preset.patientTarget
        ? `<p class="pill">switches to Patient</p><dl class="preset">${settingList(preset.patientTarget)}</dl>`
        : "";
      return `<article>
        <p class="pill">${preset.mode}</p>
        <h3>${preset.label}</h3>
        <p>${preset.summary}</p>
        <dl class="preset">${settingList(preset.start)}</dl>
        ${target}
      </article>`;
    })
    .join("");
}

function eventDetail(event) {
  if (event.text) return event.text;
  if (event.reason) return event.reason;
  if (event.digit) return `digit ${event.digit}`;
  if (event.name && event.value !== undefined) return `${event.name}=${event.value}`;
  if (event.name && event.result !== undefined) {
    return `${event.name} → ${JSON.stringify(event.result)}`;
  }
  if (event.to) return `${event.from || "menu"} → ${event.to}`;
  if (event.description) return event.description;
  if (event.signals) return JSON.stringify(event.signals);
  return "";
}

function classify(event) {
  if (event.type === "prompt" || event.type === "partial") return "caller";
  if (event.type === "turn_hold") return "hold";
  if (event.type === "interrupt") return "barge";
  if (event.type === "config_switch") return "adapt";
  if (event.type === "agent_turn") return "agent";
  return "other";
}

function renderTimeline(events) {
  if (!timeline) return;
  const interesting = events.filter((event) =>
    ["prompt", "partial", "turn_hold", "interrupt", "config_switch", "agent_turn", "dtmf"].includes(
      event.type,
    ),
  );
  timeline.innerHTML = interesting
    .map((event) => {
      const kind = classify(event);
      return `<li class="${kind}">
        <span class="dot"></span>
        <div>
          <strong>${kindLabel(kind)}</strong>
          <p>${escapeHtml(String(eventDetail(event) || event.type))}</p>
        </div>
      </li>`;
    })
    .join("");
}

function kindLabel(kind) {
  if (kind === "caller") return "Caller utterance";
  if (kind === "hold") return "Disfluency hold";
  if (kind === "barge") return "Agent barge-in";
  if (kind === "adapt") return "Adaptive config switch";
  if (kind === "agent") return "Agent turn";
  return "Event";
}

function renderEvents(events) {
  currentEvents = events;
  renderTimeline(events);
  eventStream.innerHTML = events
    .map((event) => {
      return `<li class="${event.type}">
        <span>${new Date(event.tsMs || event.ts || Date.now()).toLocaleTimeString()}</span>
        <span class="type">${event.type}</span>
        <span>${escapeHtml(String(eventDetail(event)))}</span>
      </li>`;
    })
    .join("");
}

function escapeHtml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

let selectedCallSid = "";
let replaying = false;
let currentEvents = [];

async function loadCalls(selectSid) {
  if (replaying && !selectSid) return;
  try {
    if (STATIC_BUILD) {
      await loadSampleTrace();
      return;
    }
    const response = await fetchFirst(["/api/calls"]);
    const data = await response.json();
    if (!data.calls.length) {
      await loadSampleTrace();
      return;
    }
    callList.innerHTML = data.calls
      .map(
        (call) => `<li><button type="button" data-sid="${call.callSid}">
          <strong>${call.callSid}</strong><br />
          ${call.mode || "unknown"} · ${call.eventCount} events
          ${call.adaptiveSwitched ? " · adapted" : ""}
        </button></li>`,
      )
      .join("");
    callList.querySelectorAll("button").forEach((button) => {
      button.addEventListener("click", () => openCall(button.dataset.sid));
    });
    const next = selectSid || selectedCallSid || data.calls[0].callSid;
    await openCall(next);
  } catch {
    await loadSampleTrace();
  }
}

async function loadSampleTrace() {
  const response = await fetchFirst(["./data/sample-trace.jsonl", "./sample-trace.jsonl"]);
  const text = await response.text();
  const events = text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  replaying = true;
  callList.innerHTML = "<li class='meta'>Sample Adaptive trace</li>";
  callMeta.textContent = `sample-trace.jsonl · ${events.length} events`;
  renderEvents(events);
}

async function openCall(callSid) {
  replaying = false;
  const response = await fetch(`/api/calls/${encodeURIComponent(callSid)}`);
  const data = await response.json();
  selectedCallSid = callSid;
  callMeta.textContent = `${callSid} · ${data.events.length} events`;
  renderEvents(data.events);
  callList.querySelectorAll("button").forEach((button) => {
    button.classList.toggle("active", button.dataset.sid === callSid);
  });
}

function fmt(value) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number" && value <= 1) return `${Math.round(value * 1000) / 10}%`;
  return String(value);
}

function fmtMs(value) {
  if (value === null || value === undefined) return "—";
  const sign = value > 0 ? "+" : "";
  return `${sign}${value} ms`;
}

function fmtCi(ci) {
  if (!ci) return "—";
  return `${fmt(ci.low)}–${fmt(ci.high)}`;
}

async function loadScorecard() {
  const response = await fetchFirst(["/api/scorecard", "./data/latest.json", "./latest.json"]);
  const data = await response.json();
  const source = data.source || data.mode || "placeholder";
  if (scorecardBadge) {
    scorecardBadge.textContent =
      source === "live_pstn"
        ? "Live PSTN Benchmark"
        : source === "simulated"
          ? "Simulated Benchmark"
          : "Placeholder";
    scorecardBadge.dataset.source = source;
  }
  if (scorecardNote) {
    const failureCount = Array.isArray(data.failures) ? data.failures.length : 0;
    scorecardNote.textContent =
      source === "simulated"
        ? "These cells are from an offline dry-run. Live PSTN runs will replace them. Never treat this badge as live."
        : source === "live_pstn"
          ? failureCount
            ? `Live PSTN benchmark calls. ${failureCount} cell(s) failed, timed out, or lacked traces and are listed below — not scored as success.`
            : "These cells are from live PSTN benchmark calls."
          : "Placeholder rows use the live schema. Run pnpm benchmark --dry-run to fill them.";
  }
  if (detectorMetrics) {
    const failureSummary =
      Array.isArray(data.failures) && data.failures.length
        ? ` · failures ${data.failures.length} (${data.failures
            .slice(0, 4)
            .map((row) => `${row.stack}/${row.persona}/${row.status}`)
            .join(", ")}${data.failures.length > 4 ? ", …" : ""})`
        : "";
    detectorMetrics.textContent = data.detector
      ? `Held-out detector · precision ${fmt(data.detector.precision)} · recall ${fmt(data.detector.recall)} · F1 ${fmt(data.detector.f1)} · n=${data.detector.n}${failureSummary}`
      : `Detector metrics appear after the next benchmark run.${failureSummary}`;
  }
  const headline = data.headline || [];
  if (headlineBody) {
    headlineBody.innerHTML = headline
      .map(
        (row) => `<tr>
          <td>${row.stack}</td>
          <td>${row.n}</td>
          <td>${fmt(row.taskSuccess)}</td>
          <td>${fmtCi(row.ci95)}</td>
          <td>${fmt(row.prematureBargeInRate)}</td>
          <td>${fmt(row.turnSplitRate)}</td>
          <td>${fmtMs(row.fluentLatencyCostMs)}</td>
        </tr>`,
      )
      .join("");
  }
  scorecardBody.innerHTML = (data.rows || [])
    .map((row) => {
      const metrics = row.metrics;
      return `<tr>
        <td>${row.label}</td>
        <td>${row.persona}</td>
        <td>${row.scenario}</td>
        <td>${row.n}</td>
        <td>${fmt(metrics.taskSuccess)}</td>
        <td>${fmt(metrics.turnSplitRate)}</td>
        <td>${fmt(metrics.prematureBargeInRate)}</td>
        <td>${metrics.responseLatencyMs ?? "—"}</td>
        <td><span class="pill">${source === "placeholder" ? row.status : source}</span></td>
      </tr>`;
    })
    .join("");
  renderPatience(data.patienceCurve || []);
}

function renderPatience(points) {
  if (!patienceCurve) return;
  if (!points.length) {
    patienceCurve.innerHTML = "<p class='meta'>No patience-curve points yet.</p>";
    return;
  }
  const stacks = [...new Set(points.map((point) => point.stack))];
  patienceCurve.innerHTML = stacks
    .map((stack) => {
      const series = points.filter((point) => point.stack === stack);
      const bars = series
        .map((point) => {
          const height = Math.round((point.survivalRate || 0) * 100);
          return `<div class="bar-wrap">
            <div class="bar" style="height:${height}%"></div>
            <span>${point.seconds}s</span>
            <small>${fmt(point.survivalRate)}</small>
          </div>`;
        })
        .join("");
      return `<article class="curve-card"><h3>${stack}</h3><div class="bars">${bars}</div></article>`;
    })
    .join("");
}

async function loadFixKit() {
  try {
    const response = await fetchFirst(["/api/fix-kit", "./data/fix-kit.json"]);
    const data = await response.json();
    if (twimlSnippet) twimlSnippet.textContent = data.twiml?.patient || data.patientTwiml || "";
    if (nodeHelper) nodeHelper.textContent = data.node || "";
    if (pythonHelper) pythonHelper.textContent = data.python || "";
  } catch {
    if (twimlSnippet) {
      twimlSnippet.textContent = "See packages/fix-kit/snippets/patient.twiml.xml";
    }
  }
}

refreshCalls?.addEventListener("click", () => {
  replaying = false;
  void loadCalls();
});
jsonlUpload?.addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const text = await file.text();
  const events = text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  replaying = true;
  selectedCallSid = "";
  callMeta.textContent = `${file.name} · ${events.length} events`;
  renderEvents(events);
});
downloadTrace?.addEventListener("click", () => {
  const blob = new Blob([JSON.stringify(currentEvents, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${selectedCallSid || "callcheck-trace"}.json`;
  link.click();
  URL.revokeObjectURL(url);
});

document.querySelectorAll(".copy-btn").forEach((button) => {
  button.addEventListener("click", async () => {
    const from = button.getAttribute("data-copy-from");
    const text = from
      ? document.getElementById(from)?.textContent || ""
      : button.getAttribute("data-copy") || "";
    await navigator.clipboard.writeText(text);
    button.textContent = "Copied";
    setTimeout(() => {
      button.textContent = from ? "Copy TwiML" : button.getAttribute("data-copy") || "Copy";
    }, 1200);
  });
});

await Promise.all([loadPresets(), loadCalls(), loadScorecard(), loadFixKit()]);
setInterval(() => loadCalls(), 4000);
