import { describe, expect, it } from "vitest";
import { allTwimlSnippets, NODE_CONFIG_HELPER, PYTHON_CONFIG_HELPER, twimlSnippet } from "./snippets.js";

describe("Fix Kit snippets", () => {
  it("emits drop-in TwiML for every mode", () => {
    const snippets = allTwimlSnippets();
    expect(Object.keys(snippets)).toEqual([
      "default",
      "turn_detection",
      "patient",
      "adaptive",
    ]);
    expect(twimlSnippet("patient")).toContain('speechTimeout="5000"');
    expect(twimlSnippet("adaptive")).toContain('value="adaptive"');
  });

  it("ships Node and Python config-message helpers", () => {
    expect(NODE_CONFIG_HELPER).toContain("buildPatientSwitchMessage");
    expect(PYTHON_CONFIG_HELPER).toContain("build_patient_switch_message");
  });
});
