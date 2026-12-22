const themeToggle = document.getElementById("themeToggle");
const presetGrid = document.getElementById("presetGrid");
const callList = document.getElementById("callList");
const eventStream = document.getElementById("eventStream");
const callMeta = document.getElementById("callMeta");
const scorecardBody = document.getElementById("scorecardBody");
const scorecardBadge = document.getElementById("scorecardBadge");
const scorecardNote = document.getElementById("scorecardNote");
const patienceCurve = document.getElementById("patienceCurve");
const refreshCalls = document.getElementById("refreshCalls");
const jsonlUpload = document.getElementById("jsonlUpload");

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

function settingList(settings) {
  if (!settings) return "";
  return Object.entries(settings)
    .map(([key, value]) => `<dt>${key}</dt><dd>${String(value)}</dd>`)
    .join("");
}

async function loadPresets() {
  const response = await fetch("/api/presets");
  const data = await response.json();
  presetGrid.innerHTML = Object.values(data.presets)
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

function renderEvents(events) {
  eventStream.innerHTML = events
    .map((event) => {
      return `<li class="${event.type}">
        <span>${new Date(event.tsMs || event.ts).toLocaleTimeString()}</span>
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

async function loadCalls(selectSid) {
  if (replaying && !selectSid) return;
  const response = await fetch("/api/calls");
  const data = await response.json();
  if (!data.calls.length) {
    callList.innerHTML = "<li class='meta'>No calls yet. Run <code>pnpm simulate</code> or place a live call.</li>";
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

async function loadScorecard() {
  const response = await fetch("/api/scorecard");
  const data = await response.json();
  const source = data.source || "placeholder";
  if (scorecardBadge) {
    scorecardBadge.textContent =
      source === "live_pstn" ? "Live PSTN" : source === "simulated" ? "Simulated" : "Placeholder";
  }
  if (scorecardNote) {
    scorecardNote.textContent =
      source === "simulated"
        ? "These cells are from an offline dry-run. Live PSTN runs will replace them."
        : source === "live_pstn"
          ? "These cells are from live PSTN benchmark calls."
          : "Placeholder rows use the live schema. Run pnpm benchmark --dry-run to fill them.";
  }
  scorecardBody.innerHTML = data.rows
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
        <td>${fmt(metrics.responseLatencyMs)}</td>
        <td><span class="pill">${source === "placeholder" ? row.status : source}</span></td>
      </tr>`;
    })
    .join("");
  if (patienceCurve) {
    const points = data.patienceCurve || [];
    if (!points.length) {
      patienceCurve.innerHTML = "";
    } else {
      patienceCurve.innerHTML = `<table>
        <thead><tr><th>Stack</th><th>Block</th><th>Survival</th><th>N</th></tr></thead>
        <tbody>
          ${points
            .map(
              (point) => `<tr>
                <td>${point.stack}</td>
                <td>${point.seconds}s</td>
                <td>${fmt(point.survivalRate)}</td>
                <td>${point.n}</td>
              </tr>`,
            )
            .join("")}
        </tbody>
      </table>`;
    }
  }
}

function fmt(value) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number" && value <= 1) return `${Math.round(value * 1000) / 10}%`;
  return String(value);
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

await Promise.all([loadPresets(), loadCalls(), loadScorecard()]);
setInterval(() => loadCalls(), 4000);
