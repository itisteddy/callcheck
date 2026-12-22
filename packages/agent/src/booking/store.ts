export interface Appointment {
  reference: string;
  name: string;
  day: string;
  time: string;
  service: string;
}

export interface Slot {
  day: string;
  time: string;
}

const SEED_APPOINTMENTS: Appointment[] = [
  {
    reference: "REF-1042",
    name: "Alex Rivera",
    day: "Thursday",
    time: "10:00 AM",
    service: "annual checkup",
  },
  {
    reference: "REF-2088",
    name: "Jordan Lee",
    day: "Friday",
    time: "2:30 PM",
    service: "dental cleaning",
  },
];

const OPEN_SLOTS: Slot[] = [
  { day: "Monday", time: "9:00 AM" },
  { day: "Monday", time: "2:00 PM" },
  { day: "Tuesday", time: "11:00 AM" },
  { day: "Tuesday", time: "3:00 PM" },
  { day: "Wednesday", time: "10:00 AM" },
  { day: "Wednesday", time: "4:00 PM" },
  { day: "Thursday", time: "1:00 PM" },
  { day: "Friday", time: "9:30 AM" },
  { day: "Friday", time: "2:00 PM" },
];

function cloneAppointments(): Appointment[] {
  return SEED_APPOINTMENTS.map((row) => ({ ...row }));
}

export class BookingStore {
  private appointments: Appointment[] = cloneAppointments();

  reset(): void {
    this.appointments = cloneAppointments();
  }

  list(): Appointment[] {
    return this.appointments.map((row) => ({ ...row }));
  }

  lookup(query: { reference?: string; name?: string }): Appointment | undefined {
    const reference = query.reference?.trim().toUpperCase();
    const name = query.name?.trim().toLowerCase();
    return this.appointments.find((row) => {
      if (reference && row.reference === reference) return true;
      if (name && row.name.toLowerCase() === name) return true;
      return false;
    });
  }

  availableSlots(day?: string): Slot[] {
    const taken = new Set(this.appointments.map((row) => `${row.day}|${row.time}`));
    return OPEN_SLOTS.filter((slot) => {
      if (day && slot.day.toLowerCase() !== day.toLowerCase()) return false;
      return !taken.has(`${slot.day}|${slot.time}`);
    }).map((slot) => ({ ...slot }));
  }

  isOpen(day: string, time: string): boolean {
    return this.availableSlots(day).some(
      (slot) => slot.time.toLowerCase() === time.toLowerCase(),
    );
  }

  reschedule(reference: string, day: string, time: string): Appointment {
    const appointment = this.lookup({ reference });
    if (!appointment) {
      throw new Error(`Unknown reference ${reference}`);
    }
    if (!this.isOpen(day, time)) {
      throw new Error(`Slot ${day} ${time} is not open`);
    }
    appointment.day = day;
    appointment.time = time;
    const stored = this.appointments.find((row) => row.reference === appointment.reference);
    if (stored) {
      stored.day = day;
      stored.time = time;
    }
    return { ...appointment };
  }
}

export const bookingStore = new BookingStore();
