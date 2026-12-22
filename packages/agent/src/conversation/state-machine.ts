import { SPOKEN } from "@callcheck/fix-kit";
import { bookingStore, type Appointment } from "../booking/store.js";
import {
  captureDtmfSlot,
  captureSlots,
  digitsToReference,
  type CapturedSlots,
} from "../booking/slots.js";

export type ConversationPhase =
  | "identify"
  | "confirm_identity"
  | "choose_slot"
  | "confirm_booking"
  | "done";

export interface ConversationState {
  phase: ConversationPhase;
  appointment?: Appointment;
  pendingDay?: string;
  pendingTime?: string;
  lastPrompt: string;
}

export interface TurnResult {
  say: string;
  state: ConversationState;
  hangup: boolean;
  toolCalls: Array<{ name: string; args: Record<string, string>; result: unknown }>;
}

export function createConversationState(): ConversationState {
  return {
    phase: "identify",
    lastPrompt: SPOKEN.greeting,
  };
}

function mergeSlots(text: string, extra?: CapturedSlots): CapturedSlots {
  return { ...captureSlots(text), ...extra };
}

export function handleConversationTurn(
  state: ConversationState,
  utterance: string,
  dtmfDigits?: string,
): TurnResult {
  const toolCalls: TurnResult["toolCalls"] = [];
  const slots = mergeSlots(utterance);
  if (dtmfDigits) {
    const reference = digitsToReference(dtmfDigits);
    if (reference) slots.reference = reference;
    if (dtmfDigits.includes("#") && state.phase === "confirm_booking") {
      slots.affirmative = true;
    }
    if (dtmfDigits.includes("*")) {
      slots.negative = true;
    }
    if (state.phase === "choose_slot") {
      const mapped = captureDtmfSlot(dtmfDigits);
      if (mapped.day) slots.day = mapped.day;
      if (mapped.time) slots.time = mapped.time;
    }
  }

  if (state.phase === "done") {
    return { say: SPOKEN.goodbye, state, hangup: true, toolCalls };
  }

  if (state.phase === "identify") {
    const appointment = bookingStore.lookup({
      reference: slots.reference,
      name: slots.name,
    });
    toolCalls.push({
      name: "lookup_appointment",
      args: {
        reference: slots.reference ?? "",
        name: slots.name ?? "",
      },
      result: appointment ?? null,
    });
    if (!appointment) {
      const next = { ...state, lastPrompt: slots.reference || slots.name ? SPOKEN.notFound : SPOKEN.askReference };
      return { say: next.lastPrompt, state: next, hangup: false, toolCalls };
    }
    const say = SPOKEN.confirmIdentity(appointment.name, appointment.day, appointment.time);
    return {
      say,
      state: { ...state, phase: "confirm_identity", appointment, lastPrompt: say },
      hangup: false,
      toolCalls,
    };
  }

  if (state.phase === "confirm_identity") {
    if (slots.negative) {
      const say = SPOKEN.askReference;
      return {
        say,
        state: { phase: "identify", lastPrompt: say },
        hangup: false,
        toolCalls,
      };
    }
    if (!slots.affirmative && !slots.day) {
      const say = state.appointment
        ? SPOKEN.confirmIdentity(state.appointment.name, state.appointment.day, state.appointment.time)
        : SPOKEN.repeat;
      return { say, state: { ...state, lastPrompt: say }, hangup: false, toolCalls };
    }
    const say = SPOKEN.askSlot;
    return {
      say,
      state: { ...state, phase: "choose_slot", lastPrompt: say },
      hangup: false,
      toolCalls,
    };
  }

  if (state.phase === "choose_slot") {
    const day = slots.day ?? state.pendingDay;
    const time = slots.time ?? state.pendingTime;
    if (!day || !time) {
      const say = day
        ? `I have ${day}. What time should I use? You can say a time or press a keypad option.`
        : SPOKEN.askSlot;
      return {
        say,
        state: { ...state, pendingDay: day, pendingTime: time, lastPrompt: say },
        hangup: false,
        toolCalls,
      };
    }
    const open = bookingStore.isOpen(day, time);
    toolCalls.push({
      name: "list_available_slots",
      args: { day },
      result: bookingStore.availableSlots(day),
    });
    if (!open) {
      const say = SPOKEN.slotUnavailable(day, time);
      return {
        say,
        state: { ...state, pendingDay: undefined, pendingTime: undefined, lastPrompt: say },
        hangup: false,
        toolCalls,
      };
    }
    const say = SPOKEN.confirmChange(day, time);
    return {
      say,
      state: {
        ...state,
        phase: "confirm_booking",
        pendingDay: day,
        pendingTime: time,
        lastPrompt: say,
      },
      hangup: false,
      toolCalls,
    };
  }

  // confirm_booking
  if (slots.negative) {
    const say = SPOKEN.askSlot;
    return {
      say,
      state: {
        ...state,
        phase: "choose_slot",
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
        ? SPOKEN.confirmChange(state.pendingDay, state.pendingTime)
        : SPOKEN.repeat;
    return { say, state: { ...state, lastPrompt: say }, hangup: false, toolCalls };
  }

  if (!state.appointment || !state.pendingDay || !state.pendingTime) {
    const say = SPOKEN.askSlot;
    return {
      say,
      state: { ...state, phase: "choose_slot", lastPrompt: say },
      hangup: false,
      toolCalls,
    };
  }

  const updated = bookingStore.reschedule(
    state.appointment.reference,
    state.pendingDay,
    state.pendingTime,
  );
  toolCalls.push({
    name: "reschedule_appointment",
    args: {
      reference: state.appointment.reference,
      day: state.pendingDay,
      time: state.pendingTime,
    },
    result: updated,
  });
  const say = SPOKEN.booked(updated.day, updated.time, updated.reference);
  return {
    say,
    state: { ...state, phase: "done", appointment: updated, lastPrompt: say },
    hangup: true,
    toolCalls,
  };
}
