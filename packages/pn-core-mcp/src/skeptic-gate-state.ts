import { strictSkepticGatesEnabled } from "./features.js";

/**
 * Every state key a human gate sets (ADR-0033). Under strict gate records each must be a
 * structured record from workflow_confirm, and step-sequence checks its gate_id against the gate
 * log, bound to run, workflow type, step and gate type. One list for every check.
 */
export const GATE_RECORD_KEYS = [
  "skepticPassed",
  "skepticOutputPassed",
  "reviewComplete",
  "reviewPassed",
  "ipClearance",
  "qcPassed",
  "signOffConfirmed",
  "verdictLocked",
  "specConfirmed",
  "planConfirmed",
  "scopeConfirmed",
  "routeConfirmed",
] as const;

export type GateRecordKey = (typeof GATE_RECORD_KEYS)[number];

/** Keys only a skeptic gate may back; every other gate key refuses a skeptic gate. */
export const SKEPTIC_GATE_KEYS: ReadonlySet<string> = new Set([
  "skepticPassed",
  "skepticOutputPassed",
]);

export type SkepticGateRecord = {
  verdict: string;
  go_no_go?: string;
  gate_id: string;
  confirmed_at: string;
};

export function isSkepticGateRecord(value: unknown): value is SkepticGateRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const o = value as Record<string, unknown>;
  return (
    typeof o.verdict === "string" &&
    typeof o.gate_id === "string" &&
    typeof o.confirmed_at === "string"
  );
}

/**
 * True when a gate record says no: verdict "revise", or a go_no_go of "no_go" (ADR-0034). The
 * verdict decides; go_no_go is not needed in a record and can only make it stricter.
 */
export function isNoGoRecord(value: unknown): value is SkepticGateRecord {
  return isSkepticGateRecord(value) && (value.verdict === "revise" || value.go_no_go === "no_go");
}

function isInvolvedIntent(state: Record<string, unknown>): boolean {
  return state.intent === "involved";
}

/** Strict gate records when global flag is on or workflow intent is involved. */
export function strictGateRecordsRequired(state: Record<string, unknown>): boolean {
  return strictSkepticGatesEnabled() || isInvolvedIntent(state);
}

/**
 * Checks on the gate keys a step consumes. A no-go record blocks in every mode unless the call
 * carries a ticket, which the handler validates and consumes (ADR-0034). Bare flags are refused
 * under strict gate records only.
 */
export function applySkepticGateStateChecks(
  step: number,
  state: Record<string, unknown>,
  requiredFromState: string[]
): { error?: string; warning?: string } | undefined {
  const strict = strictGateRecordsRequired(state);

  for (const key of GATE_RECORD_KEYS) {
    if (!requiredFromState.includes(key)) continue;
    const val = state[key];
    if (val === undefined || val === null) continue;

    if (isNoGoRecord(val)) {
      const ticket = state.pncoreHumanGateTicket;
      if (typeof ticket !== "string" || ticket.trim() === "") {
        return {
          error: `Step ${step} blocked: ${key} is a no_go gate (verdict "${val.verdict}"). Address the must_fix items, run the gate again and pass the new record. When the person accepts the risk, confirm a new gate with verdict conditional_go, or call approval_checkpoint for a ticket.`,
        };
      }
    }
    if (!strict) continue;

    if (val === true) {
      const msg = `[strictSkepticGates] ${key} is bare true; after the user confirms, set ${key} to { verdict, gate_id, confirmed_at } from workflow_confirm.`;
      return { error: `Step ${step} blocked: ${msg}` };
    }

    if (val !== false && !isSkepticGateRecord(val)) {
      const msg = `[strictSkepticGates] ${key} must be a structured gate record from workflow_confirm, not a bare flag.`;
      return { error: `Step ${step} blocked: ${msg}` };
    }
  }

  return undefined;
}

/**
 * True when a gate record says no. The engine then advances only on a ticket that
 * approval_checkpoint issued for this run and step; the workflow_step handler validates and
 * consumes it (a non-empty string is not enough). No state boolean exempts it (ADR-0033).
 * Under strict records any no-go record in state counts; otherwise only the keys this step
 * consumes, `requiredFromState` (ADR-0034).
 */
export function noGoTicketRequired(
  state: Record<string, unknown>,
  requiredFromState: readonly string[] = []
): boolean {
  const strict = strictGateRecordsRequired(state);
  return GATE_RECORD_KEYS.some(
    (key) => (strict || requiredFromState.includes(key)) && isNoGoRecord(state[key])
  );
}

/**
 * media_director IP and likeness gate (ADR-0031). Runs in every mode, not only under strict
 * records: a failed or open clearance never advances. A record must carry verdict "proceed",
 * which the human gives only after the subject is original or licensed. A bare `true` still
 * passes in default mode; strict records require a workflow_confirm record (see above).
 */
export function ipClearanceError(
  step: number,
  state: Record<string, unknown>,
  requiredFromState: string[]
): string | undefined {
  if (!requiredFromState.includes("ipClearance")) return undefined;
  const val = state.ipClearance;
  if (val === false) {
    return `Step ${step} blocked: ipClearance is false. The subject uses third-party characters, franchises or trademarks. Replace it with an original design and ask the licensing question again, or stop the run.`;
  }
  if (isSkepticGateRecord(val) && val.verdict !== "proceed") {
    return `Step ${step} blocked: ipClearance.verdict is "${val.verdict}". Only "proceed" advances, after the person confirms the subject is original or licensed.`;
  }
  return undefined;
}
