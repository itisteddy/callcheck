export interface Prescription {
  rx: string;
  medication: string;
  status: "ready_to_refill" | "scheduled";
  pickupDay?: string;
  pickupTime?: string;
}

export interface PickupSlot {
  day: string;
  time: string;
}

const SEED: Prescription[] = [
  { rx: "RX-4401", medication: "metformin", status: "ready_to_refill" },
  { rx: "RX-7720", medication: "albuterol inhaler", status: "ready_to_refill" },
];

const PICKUP_SLOTS: PickupSlot[] = [
  { day: "Monday", time: "9:00 AM" },
  { day: "Monday", time: "4:00 PM" },
  { day: "Tuesday", time: "11:00 AM" },
  { day: "Wednesday", time: "10:00 AM" },
  { day: "Thursday", time: "1:00 PM" },
  { day: "Friday", time: "9:30 AM" },
  { day: "Friday", time: "3:00 PM" },
];

function clone(): Prescription[] {
  return SEED.map((row) => ({ ...row }));
}

export class PharmacyStore {
  private prescriptions: Prescription[] = clone();

  reset(): void {
    this.prescriptions = clone();
  }

  list(): Prescription[] {
    return this.prescriptions.map((row) => ({ ...row }));
  }

  lookup(rx: string | undefined): Prescription | undefined {
    const normalized = rx?.trim().toUpperCase();
    if (!normalized) return undefined;
    return this.prescriptions.find((row) => row.rx === normalized);
  }

  availableSlots(day?: string): PickupSlot[] {
    return PICKUP_SLOTS.filter((slot) => !day || slot.day.toLowerCase() === day.toLowerCase()).map(
      (slot) => ({ ...slot }),
    );
  }

  isOpen(day: string, time: string): boolean {
    return this.availableSlots(day).some((slot) => slot.time.toLowerCase() === time.toLowerCase());
  }

  schedulePickup(rx: string, day: string, time: string): Prescription {
    const prescription = this.lookup(rx);
    if (!prescription) throw new Error(`Unknown prescription ${rx}`);
    if (!this.isOpen(day, time)) throw new Error(`Pickup ${day} ${time} is not open`);
    prescription.status = "scheduled";
    prescription.pickupDay = day;
    prescription.pickupTime = time;
    const stored = this.prescriptions.find((row) => row.rx === prescription.rx);
    if (stored) {
      stored.status = "scheduled";
      stored.pickupDay = day;
      stored.pickupTime = time;
    }
    return { ...prescription };
  }
}

export const pharmacyStore = new PharmacyStore();
