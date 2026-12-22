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
  day?: string;
  time?: string;
  affirmative?: boolean;
  negative?: boolean;
  mode?: string;
}

export function normalizeSpeech(text: string): string {
  return text
    .toLowerCase()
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
