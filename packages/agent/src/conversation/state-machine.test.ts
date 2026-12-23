import { beforeEach, describe, expect, it } from "vitest";
import { bookingStore } from "../booking/store.js";
import { createConversationState, handleConversationTurn } from "./state-machine.js";

describe("rescheduling state machine", () => {
  beforeEach(() => {
    bookingStore.reset();
  });

  it("completes a fluent reschedule and writes the new slot", () => {
    let state = createConversationState();

    let turn = handleConversationTurn(state, "REF-1042");
    expect(turn.say).toMatch(/Alex Rivera/);
    expect(turn.state.phase).toBe("confirm_identity");
    state = turn.state;

    turn = handleConversationTurn(state, "yes");
    expect(turn.state.phase).toBe("choose_slot");
    state = turn.state;

    turn = handleConversationTurn(state, "Friday at 2 PM");
    expect(turn.say).toMatch(/Friday/);
    expect(turn.state.phase).toBe("confirm_booking");
    state = turn.state;

    turn = handleConversationTurn(state, "yes");
    expect(turn.hangup).toBe(true);
    expect(turn.state.phase).toBe("done");
    expect(bookingStore.lookup({ reference: "REF-1042" })).toMatchObject({
      day: "Friday",
      time: "2:00 PM",
    });
  });

  it("looks up a booking from keypad digits", () => {
    const turn = handleConversationTurn(createConversationState(), "", "1042");
    expect(turn.state.appointment?.reference).toBe("REF-1042");
  });

  it("captures a keypad day and time during slot selection", () => {
    let state = createConversationState();
    state = handleConversationTurn(state, "REF-1042").state;
    state = handleConversationTurn(state, "yes").state;
    const turn = handleConversationTurn(state, "", "56");
    expect(turn.state.phase).toBe("confirm_booking");
    expect(turn.say).toMatch(/Friday/);
  });

  it("rejects a closed slot and stays in choose_slot", () => {
    let state = createConversationState();
    state = handleConversationTurn(state, "Alex Rivera").state;
    state = handleConversationTurn(state, "yes").state;
    const turn = handleConversationTurn(state, "Thursday at 10 AM");
    expect(turn.state.phase).toBe("choose_slot");
    expect(turn.say).toMatch(/not open/);
  });
});
