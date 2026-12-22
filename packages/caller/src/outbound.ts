export interface OutboundCallRequest {
  accountSid: string;
  authToken: string;
  from: string;
  to: string;
  twimlUrl: string;
  fetchImpl?: typeof fetch;
}

export interface OutboundCallResult {
  callSid: string;
  status: string;
}

/** Place an outbound Programmable Voice call. Live PSTN only — never used by --dry-run. */
export async function createOutboundCall(request: OutboundCallRequest): Promise<OutboundCallResult> {
  const fetchImpl = request.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    From: request.from,
    To: request.to,
    Url: request.twimlUrl,
  });
  const auth = Buffer.from(`${request.accountSid}:${request.authToken}`).toString("base64");
  const response = await fetchImpl(
    `https://api.twilio.com/2010-04-01/Accounts/${request.accountSid}/Calls.json`,
    {
      method: "POST",
      headers: {
        authorization: `Basic ${auth}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body,
    },
  );
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Twilio outbound call failed (${response.status}): ${text.slice(0, 300)}`);
  }
  const json = (await response.json()) as { sid?: string; status?: string };
  if (!json.sid) throw new Error("Twilio outbound call response missing sid");
  return { callSid: json.sid, status: json.status ?? "queued" };
}
