export interface OutboundCallRequest {
  accountSid: string;
  authToken: string;
  from: string;
  to: string;
  twimlUrl: string;
  statusCallback?: string;
  timeoutSeconds?: number;
  fetchImpl?: typeof fetch;
}

export interface OutboundCallResult {
  callSid: string;
  status: string;
}

function authHeader(accountSid: string, authToken: string): string {
  return `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`;
}

/** Place an outbound Programmable Voice call. Live PSTN only — never used by --dry-run. */
export async function createOutboundCall(request: OutboundCallRequest): Promise<OutboundCallResult> {
  const fetchImpl = request.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    From: request.from,
    To: request.to,
    Url: request.twimlUrl,
  });
  if (request.statusCallback) body.set("StatusCallback", request.statusCallback);
  if (request.timeoutSeconds !== undefined) body.set("Timeout", String(request.timeoutSeconds));

  const response = await fetchImpl(
    `https://api.twilio.com/2010-04-01/Accounts/${request.accountSid}/Calls.json`,
    {
      method: "POST",
      headers: {
        authorization: authHeader(request.accountSid, request.authToken),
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

export async function fetchCallStatus(options: {
  accountSid: string;
  authToken: string;
  callSid: string;
  fetchImpl?: typeof fetch;
}): Promise<{ callSid: string; status: string; duration: number | null }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(
    `https://api.twilio.com/2010-04-01/Accounts/${options.accountSid}/Calls/${options.callSid}.json`,
    {
      headers: { authorization: authHeader(options.accountSid, options.authToken) },
    },
  );
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Twilio call status failed (${response.status}): ${text.slice(0, 300)}`);
  }
  const json = (await response.json()) as { sid?: string; status?: string; duration?: string };
  return {
    callSid: json.sid ?? options.callSid,
    status: json.status ?? "unknown",
    duration: json.duration !== undefined ? Number(json.duration) : null,
  };
}

export async function hangupCall(options: {
  accountSid: string;
  authToken: string;
  callSid: string;
  fetchImpl?: typeof fetch;
}): Promise<void> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(
    `https://api.twilio.com/2010-04-01/Accounts/${options.accountSid}/Calls/${options.callSid}.json`,
    {
      method: "POST",
      headers: {
        authorization: authHeader(options.accountSid, options.authToken),
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ Status: "completed" }),
    },
  );
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Twilio hangup failed (${response.status}): ${text.slice(0, 300)}`);
  }
}

export const TERMINAL_CALL_STATUSES = new Set([
  "completed",
  "busy",
  "failed",
  "no-answer",
  "canceled",
  "cancelled",
]);

export async function waitForCallTerminal(options: {
  accountSid: string;
  authToken: string;
  callSid: string;
  timeoutMs: number;
  pollMs?: number;
  fetchImpl?: typeof fetch;
  onTimeoutHangup?: boolean;
}): Promise<{ callSid: string; status: string; duration: number | null; timedOut: boolean }> {
  const started = Date.now();
  const pollMs = options.pollMs ?? 1000;
  while (Date.now() - started < options.timeoutMs) {
    const status = await fetchCallStatus(options);
    if (TERMINAL_CALL_STATUSES.has(status.status)) {
      return { ...status, timedOut: false };
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  if (options.onTimeoutHangup !== false) {
    try {
      await hangupCall(options);
    } catch {
      // Best-effort hangup; still report timeout.
    }
  }
  const finalStatus = await fetchCallStatus(options).catch(() => ({
    callSid: options.callSid,
    status: "timeout",
    duration: null,
  }));
  return { ...finalStatus, timedOut: true };
}
