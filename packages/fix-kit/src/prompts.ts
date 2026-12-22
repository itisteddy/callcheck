/**
 * Accessible spoken-prompt patterns for ConversationRelay agents.
 * Keep sentences short, never finish the caller's thought, and confirm
 * instead of making the caller repeat a captured slot.
 */
export const ACCESSIBLE_PROMPT_PATTERNS = {
  neverCompleteCallerSentence:
    "Never finish the caller's sentence. If a turn sounds unfinished, wait or ask a short clarifying question.",
  confirmDontReask:
    "When you already captured a name, reference, day, or time, confirm it back instead of asking the caller to repeat it.",
  keypadFallback:
    "Offer the keypad as an optional fallback. Never force DTMF, and never treat a pause as a wrong answer.",
  takeYourTime:
    "If the caller is repeating sounds, holding a sound, or pausing mid-sentence, say: Take your time. I'm listening.",
  shortTurns:
    "Speak in short sentences. Ask one question at a time. Avoid stacked instructions.",
} as const;

export interface SystemPromptOptions {
  modeLabel: string;
  clinicName?: string;
}

export function buildRescheduleSystemPrompt(options: SystemPromptOptions): string {
  const clinic = options.clinicName ?? "CallCheck Clinic";
  return [
    `You are the ${clinic} phone agent running in ${options.modeLabel} mode.`,
    "Your job is to reschedule an existing appointment. Do real work: look up the booking, offer open slots, and confirm the change.",
    ACCESSIBLE_PROMPT_PATTERNS.shortTurns,
    ACCESSIBLE_PROMPT_PATTERNS.neverCompleteCallerSentence,
    ACCESSIBLE_PROMPT_PATTERNS.confirmDontReask,
    ACCESSIBLE_PROMPT_PATTERNS.keypadFallback,
    ACCESSIBLE_PROMPT_PATTERNS.takeYourTime,
    "Flow: greet, collect a confirmation reference or full name, confirm identity, ask for a new day and time, confirm the booking, then close.",
    "Use the provided tools for lookup, availability, and reschedule. Do not invent appointment data.",
    "If you did not catch a value, say so plainly and ask once more. Do not hang up because the caller paused.",
    "Keep replies under 40 words unless you are reading back a confirmation.",
  ].join(" ");
}

export function buildPharmacySystemPrompt(options: SystemPromptOptions): string {
  const pharmacy = options.clinicName ?? "CallCheck Pharmacy";
  return [
    `You are the ${pharmacy} phone agent running in ${options.modeLabel} mode.`,
    "Your job is to refill a prescription. Collect the prescription number, confirm the medication, offer pickup day and time, and confirm the refill.",
    ACCESSIBLE_PROMPT_PATTERNS.shortTurns,
    ACCESSIBLE_PROMPT_PATTERNS.neverCompleteCallerSentence,
    ACCESSIBLE_PROMPT_PATTERNS.confirmDontReask,
    ACCESSIBLE_PROMPT_PATTERNS.keypadFallback,
    ACCESSIBLE_PROMPT_PATTERNS.takeYourTime,
    "Flow: greet, collect a prescription number, confirm the refill, ask for pickup day and time, confirm, then close.",
    "Use the provided tools for lookup, pickup windows, and refill. Do not invent prescription data.",
    "If you did not catch a value, say so plainly and ask once more. Do not hang up because the caller paused.",
    "Keep replies under 40 words unless you are reading back a confirmation.",
  ].join(" ");
}

export const SPOKEN = {
  greeting:
    "Hello, you've reached CallCheck Clinic. I can help you reschedule an appointment. Take your time. What is your confirmation reference, or your full name?",
  modeMenu:
    "You can say default, turn detection, patient, or adaptive. Or press 1 for default, 2 for turn detection, 3 for patient, 4 for adaptive.",
  takeYourTime: "Take your time. I'm listening.",
  askReference: "What is your confirmation reference, or your full name?",
  notFound:
    "I could not find that booking. You can say a reference like R E F 1 0 4 2, or press the digits on your keypad.",
  askSlot: "What day and time would you like instead?",
  confirmIdentity: (name: string, day: string, time: string) =>
    `I found an appointment for ${name} on ${day} at ${time}. Is that you?`,
  confirmChange: (day: string, time: string) =>
    `I can move your appointment to ${day} at ${time}. Should I confirm that change?`,
  booked: (day: string, time: string, reference: string) =>
    `You're all set. Your appointment is now ${day} at ${time}. Your reference is ${reference}. Goodbye.`,
  slotUnavailable: (day: string, time: string) =>
    `${day} at ${time} is not open. I can offer another time if you like.`,
  repeat: "Sorry, I didn't catch that. Could you say it again?",
  goodbye: "Thank you for calling CallCheck Clinic. Goodbye.",
} as const;

export const PHARMACY_SPOKEN = {
  greeting:
    "Hello, you've reached CallCheck Pharmacy. I can refill a prescription. Take your time. What is the prescription number?",
  askRx: "What is the prescription number?",
  notFound:
    "I could not find that prescription. You can say a number like R X 4 4 0 1, or press the digits on your keypad.",
  confirmRx: (medication: string, rx: string) =>
    `I found a refill for ${medication}, prescription ${rx}. Is that right?`,
  askPickup: "What day and time would you like to pick it up?",
  confirmPickup: (day: string, time: string) =>
    `I can have that ready ${day} at ${time}. Should I confirm the refill?`,
  filled: (medication: string, day: string, time: string, rx: string) =>
    `You're all set. ${medication} will be ready ${day} at ${time}. Your prescription number is ${rx}. Goodbye.`,
  slotUnavailable: (day: string, time: string) =>
    `${day} at ${time} is not an open pickup window. I can offer another time if you like.`,
  goodbye: "Thank you for calling CallCheck Pharmacy. Goodbye.",
} as const;
