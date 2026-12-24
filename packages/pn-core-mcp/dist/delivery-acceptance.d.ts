/**
 * Server-earned acceptance for full_dev step 6 (delivery ledger).
 *
 * Computed only when an attestation feature is on (disposeVerify or strictSkepticGates).
 * With both off the server has nothing it could have earned acceptance from, so it returns
 * "unearned" and writes no acceptance event, instead of marking every default run not_accepted.
 */
import { type Acceptance } from "./acceptance.js";
/**
 * `gateProblems` maps a gate key to why its record is not proven by the gate log (ADR-0034). The
 * handler computes it; without it nothing was checked, so no gate counts as human earned.
 * `humanEarned` means both gates are bound to a logged workflow_confirm prompt. It does not prove
 * that a person answered it.
 */
export declare function fullDevAcceptance(state: Record<string, unknown>, gateProblems?: Readonly<Record<string, string>>): Acceptance | "unearned";
/**
 * Verify evidence for one run (ADR-0035, scoring rule b of the 2026-12-12 war room).
 *
 * The run's whole record counts, not the ids the model lists: `verifyAttestationIds` only has to
 * name reports that exist and belong to the run. Reports are grouped per command and directory.
 * For each group the reports on the delivered tree decide: a red on that tree outranks a green
 * retry, and the red counts whichever run_id it was filed under. A group with no green from this
 * run on the delivered tree is stale. Where a test command is detected for a directory, one must
 * be green there.
 */
export declare function scoreRunVerify(state: Record<string, unknown>): {
    earned: boolean;
    reasons: string[];
};
