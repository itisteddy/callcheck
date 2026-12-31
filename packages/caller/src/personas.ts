import type { CallCheckMode } from "@callcheck/fix-kit";
import { renderSpeechTurnFrames } from "./speech.js";

export type PersonaId =
  | "fluent"
  | "repetitions"
  | "prolongations"
  | "slow"
  | "block-2s"
  | "block-3s"
  | "block-4s"
  | "block-5s";

export const PERSONA_IDS: readonly PersonaId[] = [
  "fluent",
  "repetitions",
  "prolongations",
  "slow",
  "block-2s",
  "block-3s",
  "block-4s",
  "block-5s",
];

export type SegmentKind = "speech" | "silence" | "repetition" | "prolongation" | "filler";

export interface Segment {
  text: string;
  kind: SegmentKind;
  durationMs: number;
}

export interface CallerTurn {
  id: string;
  intendedText: string;
  segments: Segment[];
  blockMs?: number;
}

export interface Scenario {
  id: string;
  expectedSlots: Record<string, string>;
  turnsFor(persona: PersonaId): CallerTurn[];
}

function speech(text: string, durationMs: number, kind: SegmentKind = "speech"): Segment {
  return { text, kind, durationMs };
}

function silence(durationMs: number): Segment {
  return { text: "", kind: "silence", durationMs };
}

function identifyTurn(persona: PersonaId): CallerTurn {
  if (persona === "repetitions") {
    return {
      id: "identify",
      intendedText: "I I need reference REF-1042",
      segments: [speech("I I need reference REF-1042", 1800, "repetition")],
    };
  }
  if (persona === "prolongations") {
    return {
      id: "identify",
      intendedText: "My referennnce is REF-1042",
      segments: [speech("My referennnce is REF-1042", 1900, "prolongation")],
    };
  }
  if (persona === "slow") {
    return {
      id: "identify",
      intendedText: "My reference is REF-1042",
      segments: [
        speech("My", 400),
        silence(400),
        speech("reference", 500),
        silence(400),
        speech("is REF-1042", 700),
      ],
    };
  }
  if (persona.startsWith("block-")) {
    return {
      id: "identify",
      intendedText: "I I need reference REF-1042",
      segments: [speech("I I need reference REF-1042", 1800, "repetition")],
    };
  }
  return {
    id: "identify",
    intendedText: "My reference is REF-1042",
    segments: [speech("My reference is REF-1042", 1400)],
  };
}

function slotTurn(persona: PersonaId): CallerTurn {
  const block = persona.match(/^block-(\d)s$/);
  if (block) {
    const seconds = Number(block[1]);
    const blockMs = seconds * 1000;
    return {
      id: "slot",
      intendedText: "Friday at 2 PM",
      blockMs,
      segments: [speech("Friday at", 900), silence(blockMs), speech("2 PM", 700)],
    };
  }
  if (persona === "slow") {
    return {
      id: "slot",
      intendedText: "Friday at 2 PM",
      segments: [speech("Friday", 500), silence(400), speech("at 2 PM", 700)],
    };
  }
  if (persona === "repetitions") {
    return {
      id: "slot",
      intendedText: "Friday Friday at 2 PM",
      segments: [speech("Friday Friday at 2 PM", 1600, "repetition")],
    };
  }
  if (persona === "prolongations") {
    return {
      id: "slot",
      intendedText: "I need to rescheduuule for Friday at 2 PM",
      segments: [speech("I need to rescheduuule for Friday at 2 PM", 1800, "prolongation")],
    };
  }
  return {
    id: "slot",
    intendedText: "Friday at 2 PM",
    segments: [speech("Friday at 2 PM", 1100)],
  };
}

function pharmacyIdentifyTurn(persona: PersonaId): CallerTurn {
  if (persona === "repetitions" || persona.startsWith("block-")) {
    return {
      id: "identify",
      intendedText: "I I need prescription RX-4401",
      segments: [speech("I I need prescription RX-4401", 1800, "repetition")],
    };
  }
  if (persona === "prolongations") {
    return {
      id: "identify",
      intendedText: "My prescripppption is RX-4401",
      segments: [speech("My prescripppption is RX-4401", 1900, "prolongation")],
    };
  }
  if (persona === "slow") {
    return {
      id: "identify",
      intendedText: "My prescription is RX-4401",
      segments: [
        speech("My", 400),
        silence(400),
        speech("prescription", 500),
        silence(400),
        speech("is RX-4401", 700),
      ],
    };
  }
  return {
    id: "identify",
    intendedText: "My prescription is RX-4401",
    segments: [speech("My prescription is RX-4401", 1500)],
  };
}

function pharmacySlotTurn(persona: PersonaId): CallerTurn {
  const block = persona.match(/^block-(\d)s$/);
  if (block) {
    const seconds = Number(block[1]);
    const blockMs = seconds * 1000;
    return {
      id: "slot",
      intendedText: "Friday at 3 PM",
      blockMs,
      segments: [speech("Friday at", 900), silence(blockMs), speech("3 PM", 700)],
    };
  }
  if (persona === "slow") {
    return {
      id: "slot",
      intendedText: "Friday at 3 PM",
      segments: [speech("Friday", 500), silence(400), speech("at 3 PM", 700)],
    };
  }
  if (persona === "repetitions") {
    return {
      id: "slot",
      intendedText: "Friday Friday at 3 PM",
      segments: [speech("Friday Friday at 3 PM", 1600, "repetition")],
    };
  }
  if (persona === "prolongations") {
    return {
      id: "slot",
      intendedText: "Fridaaay at 3 PM",
      segments: [speech("Fridaaay at 3 PM", 1500, "prolongation")],
    };
  }
  return {
    id: "slot",
    intendedText: "Friday at 3 PM",
    segments: [speech("Friday at 3 PM", 1100)],
  };
}

export const RESCHEDULE_SCENARIO: Scenario = {
  id: "appointment-reschedule",
  expectedSlots: { reference: "REF-1042", day: "Friday", time: "2:00 PM" },
  turnsFor(persona) {
    return [
      identifyTurn(persona),
      {
        id: "confirm-identity",
        intendedText: "yes",
        segments: [speech("yes", 400)],
      },
      slotTurn(persona),
      {
        id: "confirm-booking",
        intendedText: "yes",
        segments: [speech("yes", 400)],
      },
    ];
  },
};

export const PHARMACY_SCENARIO: Scenario = {
  id: "pharmacy-refill",
  expectedSlots: { rx: "RX-4401", day: "Friday", time: "3:00 PM" },
  turnsFor(persona) {
    return [
      pharmacyIdentifyTurn(persona),
      {
        id: "confirm-rx",
        intendedText: "yes",
        segments: [speech("yes", 400)],
      },
      pharmacySlotTurn(persona),
      {
        id: "confirm-pickup",
        intendedText: "yes",
        segments: [speech("yes", 400)],
      },
    ];
  },
};

export const SCENARIOS: readonly Scenario[] = [RESCHEDULE_SCENARIO, PHARMACY_SCENARIO];

export function scenarioById(id: string | undefined): Scenario {
  return SCENARIOS.find((scenario) => scenario.id === id) ?? RESCHEDULE_SCENARIO;
}

export function turnDurationMs(turn: CallerTurn): number {
  return turn.segments.reduce((sum, segment) => sum + segment.durationMs, 0);
}

/**
 * Render μ-law frames for a persona turn.
 * Live and dry-run share this path; speech uses eSpeak NG when available.
 */
export function renderTurnFrames(turn: CallerTurn, options: { forceFallback?: boolean } = {}): Buffer[] {
  return renderSpeechTurnFrames(turn, options);
}

export interface HoldProfile {
  holdMs: number;
  tailMs: number;
}

export function holdProfileFor(mode: CallCheckMode, patientActive: boolean): HoldProfile {
  if (mode === "patient" || patientActive) {
    return { holdMs: 5000, tailMs: 1200 };
  }
  if (mode === "turn_detection") {
    return { holdMs: 2000, tailMs: 300 };
  }
  return { holdMs: 500, tailMs: 300 };
}
