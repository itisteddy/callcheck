import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const dist = path.join(here, "dist");
const dataDir = path.join(dist, "data");

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });

for (const file of ["index.html", "styles.css", "app.js", "favicon.svg"]) {
  fs.copyFileSync(path.join(here, file), path.join(dist, file));
}
const distIndex = path.join(dist, "index.html");
fs.writeFileSync(
  distIndex,
  fs
    .readFileSync(distIndex, "utf8")
    .replace("<script type=\"module\" src=\"./app.js\"></script>", "<script>window.CALLCHECK_STATIC = true;</script>\n    <script type=\"module\" src=\"./app.js\"></script>"),
);

const latest = path.join(repoRoot, "benchmarks/latest.json");
if (fs.existsSync(latest)) {
  fs.copyFileSync(latest, path.join(dataDir, "latest.json"));
}

const presets = {
  presets: {
    default: {
      mode: "default",
      label: "Default",
      summary: "Standard ConversationRelay turn-taking.",
      start: { turnDetection: false, interruptSensitivity: "high", ignoreBackchannel: false },
    },
    turn_detection: {
      mode: "turn_detection",
      label: "Turn Detection",
      summary: "Twilio Turn Detection with published defaults.",
      start: { turnDetection: true, turnMinSilence: 300, eotThreshold: 0.8, speechTimeout: 2000 },
    },
    patient: {
      mode: "patient",
      label: "Patient",
      summary: "Longer silence, quieter interruptions, ignore backchannels.",
      start: {
        turnDetection: true,
        turnMinSilence: 1200,
        eotThreshold: 0.85,
        speechTimeout: 5000,
        interruptSensitivity: "low",
        ignoreBackchannel: true,
      },
    },
    adaptive: {
      mode: "adaptive",
      label: "Adaptive",
      summary: "Starts at Default, then switches to Patient after disfluent speech.",
      start: { turnDetection: false, interruptSensitivity: "high", ignoreBackchannel: false },
      patientTarget: {
        turnDetection: true,
        turnMinSilence: 1200,
        eotThreshold: 0.85,
        speechTimeout: 5000,
        interruptSensitivity: "low",
        ignoreBackchannel: true,
      },
    },
  },
};
fs.writeFileSync(path.join(dataDir, "presets.json"), `${JSON.stringify(presets, null, 2)}\n`);

const patientTwiml = fs.readFileSync(
  path.join(repoRoot, "packages/fix-kit/snippets/patient.twiml.xml"),
  "utf8",
);
const nodeHelper = `export function buildConfigMessage(settings) {
  const session = {};
  for (const [key, value] of Object.entries(settings)) {
    if (value !== undefined) session[key] = value;
  }
  return { type: "config", session };
}

export function buildPatientSwitchMessage() {
  return buildConfigMessage({
    turnDetection: true,
    turnMinSilence: 1200,
    eotThreshold: 0.85,
    speechTimeout: 5000,
    interruptible: "any",
    interruptSensitivity: "low",
    ignoreBackchannel: true,
    partialPrompts: true,
    includeInPrompt: "turn-state",
  });
}
`;
const pythonHelper = fs.readFileSync(
  path.join(repoRoot, "packages/fix-kit/python/config_message.py"),
  "utf8",
);
fs.writeFileSync(
  path.join(dataDir, "fix-kit.json"),
  `${JSON.stringify({ twiml: { patient: patientTwiml }, node: nodeHelper, python: pythonHelper }, null, 2)}\n`,
);

const sample = [
  { tsMs: 1, type: "setup", mode: "adaptive", text: "inbound" },
  { tsMs: 2, type: "agent_turn", text: "What is your confirmation reference?" },
  { tsMs: 3, type: "prompt", text: "I I need reference REF-1042", last: true },
  { tsMs: 4, type: "config_switch", from: "default", to: "patient" },
  { tsMs: 5, type: "turn_hold", text: "Friday at", reason: "incomplete_intent", holdMs: 900 },
  { tsMs: 6, type: "interrupt", utteranceUntilInterrupt: "I can move", durationUntilInterruptMs: 420 },
  { tsMs: 7, type: "prompt", text: "Friday at 2 PM", last: true },
  { tsMs: 8, type: "agent_turn", text: "I can move your appointment to Friday at 2:00 PM." },
  { tsMs: 9, type: "hangup", reason: "booking_complete" },
]
  .map((event) => JSON.stringify(event))
  .join("\n");
fs.writeFileSync(path.join(dataDir, "sample-trace.jsonl"), `${sample}\n`);
fs.mkdirSync(path.join(here, "data"), { recursive: true });
for (const file of fs.readdirSync(dataDir)) {
  fs.copyFileSync(path.join(dataDir, file), path.join(here, "data", file));
}

console.log(`scorecard static build wrote ${dist}`);
