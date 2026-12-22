function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** TwiML that connects an outbound test call to the bidirectional Media Stream. */
export function buildCallerTwiml(streamUrl: string, parameters: Record<string, string> = {}): string {
  const params = Object.entries(parameters)
    .map(
      ([name, value]) =>
        `      <Parameter name="${escapeXml(name)}" value="${escapeXml(value)}" />`,
    )
    .join("\n");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    "  <Connect>",
    `    <Stream url="${escapeXml(streamUrl)}">`,
    params,
    "    </Stream>",
    "  </Connect>",
    "</Response>",
    "",
  ]
    .filter((line) => line !== "")
    .join("\n");
}
