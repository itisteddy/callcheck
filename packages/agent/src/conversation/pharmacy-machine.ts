import { PHARMACY_SPOKEN } from "@callcheck/fix-kit";
import { pharmacyStore, type Prescription } from "../booking/pharmacy.js";
import {
  captureDtmfSlot,
  captureSlots,
  digitsToRx,
  type CapturedSlots,
} from "../booking/slots.js";
import type { TurnResult } from "./state-machine.js";

export interface PharmacyTurnResult extends Omit<TurnResult, "state"> {
  state: PharmacyState;
}

export type PharmacyPhase =
  | "identify"
  | "confirm_rx"
  | "choose_pickup"
  | "confirm_pickup"
  | "done";

export interface PharmacyState {
  phase: PharmacyPhase;
  prescription?: Prescription;
  pendingDay?: string;
  pendingTime?: string;
  lastPrompt: string;
}

export function createPharmacyState(): PharmacyState {
  return {
    phase: "identify",
    lastPrompt: PHARMACY_SPOKEN.greeting,
  };
}

function mergeSlots(text: string, extra?: CapturedSlots): CapturedSlots {
  return { ...captureSlots(text), ...extra };
}

export function handlePharmacyTurn(
  state: PharmacyState,
  utterance: string,
  dtmfDigits?: string,
): PharmacyTurnResult {
  const toolCalls: TurnResult["toolCalls"] = [];
  const slots = mergeSlots(utterance);
  if (dtmfDigits) {
    const rx = digitsToRx(dtmfDigits);
    if (rx) slots.rx = rx;
    if (state.phase === "choose_pickup") {
      const mapped = captureDtmfSlot(dtmfDigits);
      if (mapped.day) slots.day = mapped.day;
      if (mapped.time) slots.time = mapped.time;
    }
    if (dtmfDigits.includes("#") && (state.phase === "confirm_pickup" || state.phase === "confirm_rx")) {
      slots.affirmative = true;
    }
    if (dtmfDigits.includes("*")) slots.negative = true;
  }

  if (state.phase === "done") {
    return { say: PHARMACY_SPOKEN.goodbye, state, hangup: true, toolCalls };
  }

  if (state.phase === "identify") {
    const prescription = pharmacyStore.lookup(slots.rx);
    toolCalls.push({
      name: "lookup_prescription",
      args: { rx: slots.rx ?? "" },
      result: prescription ?? null,
    });
    if (!prescription) {
      const say = slots.rx ? PHARMACY_SPOKEN.notFound : PHARMACY_SPOKEN.askRx;
      return {
        say,
        state: { ...state, lastPrompt: say },
        hangup: false,
        toolCalls,
      };
    }
    const say = PHARMACY_SPOKEN.confirmRx(prescription.medication, prescription.rx);
    return {
      say,
      state: { ...state, phase: "confirm_rx", prescription, lastPrompt: say },
      hangup: false,
      toolCalls,
    };
  }

  if (state.phase === "confirm_rx") {
    if (slots.negative) {
      const say = PHARMACY_SPOKEN.askRx;
      return {
        say,
        state: { phase: "identify", lastPrompt: say },
        hangup: false,
        toolCalls,
      };
    }
    if (!slots.affirmative && !slots.day) {
      const say = state.prescription
        ? PHARMACY_SPOKEN.confirmRx(state.prescription.medication, state.prescription.rx)
        : PHARMACY_SPOKEN.askRx;
      return { say, state: { ...state, lastPrompt: say }, hangup: false, toolCalls };
    }
    const say = PHARMACY_SPOKEN.askPickup;
    return {
      say,
      state: { ...state, phase: "choose_pickup", lastPrompt: say },
      hangup: false,
      toolCalls,
    };
  }

  if (state.phase === "choose_pickup") {
    const day = slots.day ?? state.pendingDay;
    const time = slots.time ?? state.pendingTime;
    if (!day || !time) {
      const say = day
        ? `I have ${day}. What time should I use? You can say a time or press a keypad option.`
        : PHARMACY_SPOKEN.askPickup;
      return {
        say,
        state: { ...state, pendingDay: day, pendingTime: time, lastPrompt: say },
        hangup: false,
        toolCalls,
      };
    }
    toolCalls.push({
      name: "list_pickup_slots",
      args: { day },
      result: pharmacyStore.availableSlots(day),
    });
    if (!pharmacyStore.isOpen(day, time)) {
      const say = PHARMACY_SPOKEN.slotUnavailable(day, time);
      return {
        say,
        state: { ...state, pendingDay: undefined, pendingTime: undefined, lastPrompt: say },
        hangup: false,
        toolCalls,
      };
    }
    const say = PHARMACY_SPOKEN.confirmPickup(day, time);
    return {
      say,
      state: {
        ...state,
        phase: "confirm_pickup",
        pendingDay: day,
        pendingTime: time,
        lastPrompt: say,
      },
      hangup: false,
      toolCalls,
    };
  }

  if (slots.negative) {
    const say = PHARMACY_SPOKEN.askPickup;
    return {
      say,
      state: {
        ...state,
        phase: "choose_pickup",
        pendingDay: undefined,
        pendingTime: undefined,
        lastPrompt: say,
      },
      hangup: false,
      toolCalls,
    };
  }
  if (!slots.affirmative) {
    const say =
      state.pendingDay && state.pendingTime
        ? PHARMACY_SPOKEN.confirmPickup(state.pendingDay, state.pendingTime)
        : PHARMACY_SPOKEN.askPickup;
    return { say, state: { ...state, lastPrompt: say }, hangup: false, toolCalls };
  }

  if (!state.prescription || !state.pendingDay || !state.pendingTime) {
    const say = PHARMACY_SPOKEN.askPickup;
    return {
      say,
      state: { ...state, phase: "choose_pickup", lastPrompt: say },
      hangup: false,
      toolCalls,
    };
  }

  const updated = pharmacyStore.schedulePickup(
    state.prescription.rx,
    state.pendingDay,
    state.pendingTime,
  );
  toolCalls.push({
    name: "schedule_refill",
    args: {
      rx: state.prescription.rx,
      day: state.pendingDay,
      time: state.pendingTime,
    },
    result: updated,
  });
  const say = PHARMACY_SPOKEN.filled(
    updated.medication,
    updated.pickupDay ?? state.pendingDay,
    updated.pickupTime ?? state.pendingTime,
    updated.rx,
  );
  return {
    say,
    state: { ...state, phase: "done", prescription: updated, lastPrompt: say },
    hangup: true,
    toolCalls,
  };
}
