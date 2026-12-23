const DAY_ALIASES: Record<string, string> = {
  monday: "Monday",
  mon: "Monday",
  tuesday: "Tuesday",
  tue: "Tuesday",
  tues: "Tuesday",
  wednesday: "Wednesday",
  wed: "Wednesday",
  thursday: "Thursday",
  thu: "Thursday",
  thur: "Thursday",
  thurs: "Thursday",
  friday: "Friday",
  fri: "Friday",
};

const NUMBER_WORDS: Record<string, string> = {
  zero: "0",
  oh: "0",
  one: "1",
  two: "2",
  three: "3",
  four: "4",
  five: "5",
  six: "6",
  seven: "7",
  eight: "8",
  nine: "9",
};

export interface CapturedSlots {
  reference?: string;
  name?: string;
  rx?: string;
  day?: string;
  time?: string;
  affirmative?: boolean;
  negative?: boolean;
  mode?: string;
}

const DTMF_DAYS: Record<string, string> = {
  "1": "Monday",
  "2": "Tuesday",
  "3": "Wednesday",
  "4": "Thursday",
  "5": "Friday",
};

const DTMF_TIMES: Record<string, string> = {
  "1": "9:00 AM",
  "2": "9:30 AM",
  "3": "10:00 AM",
  "4": "11:00 AM",
  "5": "1:00 PM",
  "6": "2:00 PM",
  "7": "2:30 PM",
  "8": "3:00 PM",
  "9": "4:00 PM",
};

export function normalizeSpeech(text: string): string {
  return text
    .toLowerCase()
    .replace(/([a-z])\1{2,}/g, "$1")
    .replace(/[^\w\s:-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractReference(text: string): string | undefined {
  const compact = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const direct = compact.match(/REF(\d{4})/);
  if (direct) return `REF-${direct[1]}`;

  const spoken = normalizeSpeech(text)
    .split(" ")
    .map((token) => NUMBER_WORDS[token] ?? token)
    .join("");
  const spokenMatch = spoken.toUpperCase().match(/REF(\d{4})/) ?? spoken.match(/(\d{4})/);
  if (spokenMatch && /ref|reference|confirm/i.test(text + spoken)) {
    return `REF-${spokenMatch[1]}`;
  }
  if (/^\d{4}$/.test(spoken) || spokenMatch) {
    const digits = spokenMatch?.[1] ?? spoken;
    if (digits === "1042" || digits === "2088") return `REF-${digits}`;
  }
  return undefined;
}

export function extractRx(text: string): string | undefined {
  const compact = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const direct = compact.match(/RX(\d{4})/);
  if (direct) return `RX-${direct[1]}`;

  const spoken = normalizeSpeech(text)
    .split(" ")
    .map((token) => NUMBER_WORDS[token] ?? token)
    .join("");
  const spokenMatch = spoken.toUpperCase().match(/RX(\d{4})/) ?? spoken.match(/(\d{4})/);
  if (spokenMatch && /rx|prescription|refill/i.test(text + spoken)) {
    return `RX-${spokenMatch[1]}`;
  }
  if (spokenMatch && (spokenMatch[1] === "4401" || spokenMatch[1] === "7720")) {
    return `RX-${spokenMatch[1]}`;
  }
  return undefined;
}

export function extractName(text: string): string | undefined {
  const normalized = normalizeSpeech(text);
  if (/\balex(\s+rivera)?\b/.test(normalized)) return "Alex Rivera";
  if (/\bjordan(\s+lee)?\b/.test(normalized)) return "Jordan Lee";
  return undefined;
}

export function extractDay(text: string): string | undefined {
  const tokens = normalizeSpeech(text).split(" ");
  for (const token of tokens) {
    const day = DAY_ALIASES[token];
    if (day) return day;
  }
  return undefined;
}

export function extractTime(text: string): string | undefined {
  const normalized = normalizeSpeech(text);
  const match = normalized.match(
    /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?\b/,
  );
  if (!match) {
    if (/\bnoon\b/.test(normalized)) return "12:00 PM";
    if (/\btwo thirty\b/.test(normalized) || /\b2 30\b/.test(normalized)) return "2:30 PM";
    if (/\bnine thirty\b/.test(normalized)) return "9:30 AM";
    if (/\btwo\b/.test(normalized) && /\b(pm|afternoon|evening)\b/.test(normalized)) {
      return "2:00 PM";
    }
    return undefined;
  }

  let hour = Number(match[1]);
  const minute = match[2] ?? "00";
  const meridiem = match[3]?.replace(/\./g, "");
  if (Number.isNaN(hour) || hour > 23) return undefined;

  let suffix: "AM" | "PM";
  if (meridiem?.startsWith("p")) suffix = "PM";
  else if (meridiem?.startsWith("a")) suffix = "AM";
  else if (hour >= 1 && hour <= 7) suffix = "PM";
  else suffix = hour >= 12 ? "PM" : "AM";

  if (hour === 0) hour = 12;
  if (hour > 12) {
    hour -= 12;
    suffix = "PM";
  }

  return `${hour}:${minute} ${suffix}`;
}

export function extractYesNo(text: string): { affirmative?: boolean; negative?: boolean } {
  const normalized = normalizeSpeech(text);
  if (/\b(yes|yeah|yep|correct|right|confirm|please do|sounds good|that's me|thats me)\b/.test(normalized)) {
    return { affirmative: true };
  }
  if (/\b(no|nope|wrong|incorrect|cancel|don't|dont)\b/.test(normalized)) {
    return { negative: true };
  }
  return {};
}

export function extractMode(text: string): string | undefined {
  const normalized = normalizeSpeech(text);
  if (/\bturn detection\b/.test(normalized) || /\bturn_detection\b/.test(normalized)) {
    return "turn_detection";
  }
  if (/\bpatient\b/.test(normalized)) return "patient";
  if (/\badaptive\b/.test(normalized)) return "adaptive";
  if (/\bdefault\b/.test(normalized)) return "default";
  return undefined;
}

export function captureSlots(text: string): CapturedSlots {
  return {
    reference: extractReference(text),
    name: extractName(text),
    rx: extractRx(text),
    day: extractDay(text),
    time: extractTime(text),
    mode: extractMode(text),
    ...extractYesNo(text),
  };
}

export function digitsToReference(digits: string): string | undefined {
  const clean = digits.replace(/\D/g, "");
  if (clean.length >= 4) return `REF-${clean.slice(-4)}`;
  return undefined;
}

export function digitsToRx(digits: string): string | undefined {
  const clean = digits.replace(/\D/g, "");
  if (clean.length >= 4) return `RX-${clean.slice(-4)}`;
  return undefined;
}

export function dtmfDay(digit: string): string | undefined {
  return DTMF_DAYS[digit];
}

export function dtmfTime(digit: string): string | undefined {
  return DTMF_TIMES[digit];
}

/** Map keypad input during slot capture: day digit, time digit, or day+time pair. */
export function captureDtmfSlot(digits: string): { day?: string; time?: string } {
  const clean = digits.replace(/\D/g, "");
  if (clean.length === 1) {
    return { day: dtmfDay(clean) };
  }
  if (clean.length >= 2) {
    return { day: dtmfDay(clean[0]!), time: dtmfTime(clean[1]!) };
  }
  return {};
}
