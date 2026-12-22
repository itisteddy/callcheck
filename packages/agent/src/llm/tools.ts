import { pharmacyStore } from "../booking/pharmacy.js";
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
  {
    name: "lookup_prescription",
    description: "Look up a prescription by number.",
    parameters: {
      type: "object",
      properties: {
        rx: { type: "string" },
      },
    },
  },
  {
    name: "list_pickup_slots",
    description: "List open pharmacy pickup windows, optionally filtered by weekday.",
    parameters: {
      type: "object",
      properties: {
        day: { type: "string" },
      },
    },
  },
  {
    name: "schedule_refill",
    description: "Schedule a prescription refill for pickup.",
    parameters: {
      type: "object",
      properties: {
        rx: { type: "string" },
        day: { type: "string" },
        time: { type: "string" },
      },
      required: ["rx", "day", "time"],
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
  if (name === "lookup_prescription") {
    return pharmacyStore.lookup(args.rx) ?? null;
  }
  if (name === "list_pickup_slots") {
    return pharmacyStore.availableSlots(args.day);
  }
  if (name === "schedule_refill") {
    return pharmacyStore.schedulePickup(args.rx ?? "", args.day ?? "", args.time ?? "");
  }
  throw new Error(`Unknown tool ${name}`);
}
