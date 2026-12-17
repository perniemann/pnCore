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

function isInvolvedIntent(state: Record<string, unknown>): boolean {
  return state.intent === "involved";
}

/** Strict gate records when global flag is on or workflow intent is involved. */
export function strictGateRecordsRequired(state: Record<string, unknown>): boolean {
  return strictSkepticGatesEnabled() || isInvolvedIntent(state);
}

export function applySkepticGateStateChecks(
  step: number,
  state: Record<string, unknown>,
  requiredFromState: string[]
): { error?: string; warning?: string } | undefined {
  if (!strictGateRecordsRequired(state)) return undefined;

  for (const key of GATE_RECORD_KEYS) {
    if (!requiredFromState.includes(key)) continue;
    const val = state[key];
    if (val === undefined || val === null) continue;

    if (val === true) {
      const msg = `[strictSkepticGates] ${key} is bare true; after the user confirms, set ${key} to { verdict, go_no_go, gate_id, confirmed_at } from workflow_confirm.`;
      return { error: `Step ${step} blocked: ${msg}` };
    }

    if (val !== false && !isSkepticGateRecord(val)) {
      const msg = `[strictSkepticGates] ${key} must be a structured gate record from workflow_confirm, not a bare flag.`;
      return { error: `Step ${step} blocked: ${msg}` };
    }

    if (isSkepticGateRecord(val)) {
      if (val.go_no_go === "no_go") {
        const ticket = state.pncoreHumanGateTicket;
        if (typeof ticket !== "string" || ticket.trim() === "") {
          return {
            error: `Step ${step} blocked: ${key}.go_no_go is "no_go". Address must_fix items, iterate, or call approval_checkpoint before advancing.`,
          };
        }
      }
    }
  }

  return undefined;
}

/**
 * True when a strict gate record says no_go. The engine then advances only on a ticket that
 * approval_checkpoint issued for this run and step; the workflow_step handler validates and
 * consumes it (a non-empty string is not enough). No state boolean exempts it (ADR-0033).
 */
export function noGoTicketRequired(state: Record<string, unknown>): boolean {
  if (!strictGateRecordsRequired(state)) return false;
  return GATE_RECORD_KEYS.some((key) => {
    const val = state[key];
    return isSkepticGateRecord(val) && val.go_no_go === "no_go";
  });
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
