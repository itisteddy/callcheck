import { beforeEach, describe, expect, it } from "vitest";
import { pharmacyStore } from "../booking/pharmacy.js";
import { createPharmacyState, handlePharmacyTurn } from "./pharmacy-machine.js";

describe("pharmacy refill state machine", () => {
  beforeEach(() => {
    pharmacyStore.reset();
  });

  it("completes a refill and writes pickup state", () => {
    let state = createPharmacyState();
    let turn = handlePharmacyTurn(state, "RX-4401");
    expect(turn.say).toMatch(/metformin/);
    state = turn.state;
    turn = handlePharmacyTurn(state, "yes");
    expect(turn.state.phase).toBe("choose_pickup");
    state = turn.state;
    turn = handlePharmacyTurn(state, "Friday at 3 PM");
    expect(turn.state.phase).toBe("confirm_pickup");
    state = turn.state;
    turn = handlePharmacyTurn(state, "yes");
    expect(turn.hangup).toBe(true);
    expect(pharmacyStore.lookup("RX-4401")).toMatchObject({
      status: "scheduled",
      pickupDay: "Friday",
      pickupTime: "3:00 PM",
    });
  });
});
