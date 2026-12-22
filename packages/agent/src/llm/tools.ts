import { bookingStore } from "../booking/store.js";

export const TOOL_DEFINITIONS = [
  {
    name: "lookup_appointment",
    description: "Look up an existing appointment by confirmation reference or full name.",
    parameters: {
      type: "object",
      properties: {
        reference: { type: "string" },
        name: { type: "string" },
      },
    },
  },
  {
    name: "list_available_slots",
    description: "List open appointment slots, optionally filtered by weekday.",
    parameters: {
      type: "object",
      properties: {
        day: { type: "string" },
      },
    },
  },
  {
    name: "reschedule_appointment",
    description: "Move an appointment to an open day and time.",
    parameters: {
      type: "object",
      properties: {
        reference: { type: "string" },
        day: { type: "string" },
        time: { type: "string" },
      },
      required: ["reference", "day", "time"],
    },
  },
] as const;

export function executeTool(
  name: string,
  args: Record<string, string>,
): unknown {
  if (name === "lookup_appointment") {
    return bookingStore.lookup({ reference: args.reference, name: args.name }) ?? null;
  }
  if (name === "list_available_slots") {
    return bookingStore.availableSlots(args.day);
  }
  if (name === "reschedule_appointment") {
    return bookingStore.reschedule(args.reference ?? "", args.day ?? "", args.time ?? "");
  }
  throw new Error(`Unknown tool ${name}`);
}
