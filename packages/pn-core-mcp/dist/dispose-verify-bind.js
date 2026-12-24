/**
 * Bind dispose-verify attestations to implementation_tournament step 2.
 */
import { computeAcceptance } from "./acceptance.js";
import { disposeVerifyEnabled } from "./features.js";
import { gatePassed, readAllVerifyReports } from "./verify-attest.js";
function attestationIdsFromState(state) {
    const raw = state.verifyAttestationIds;
    if (Array.isArray(raw)) {
        return raw.filter((x) => typeof x === "string" && x.trim() !== "");
    }
    const gates = state.objectiveGateResults;
    if (!Array.isArray(gates))
        return [];
    const ids = [];
    for (const g of gates) {
        if (g &&
            typeof g === "object" &&
            typeof g.attestationId === "string") {
            const id = g.attestationId.trim();
            if (id)
                ids.push(id);
        }
    }
    return ids;
}
function candidateIds(state) {
    const fromCandidates = Array.isArray(state.candidates)
        ? state.candidates
            .map((c) => (c && typeof c === "object" ? c.id : undefined))
            .filter((id) => typeof id === "string" && id.trim() !== "")
        : [];
    if (fromCandidates.length > 0)
        return fromCandidates;
    const gates = state.objectiveGateResults;
    if (!Array.isArray(gates))
        return [];
    return gates
        .map((g) => g && typeof g === "object" ? g.candidate_id : undefined)
        .filter((id) => typeof id === "string" && id.trim() !== "");
}
export function applyTournamentDisposeVerify(state) {
    if (!disposeVerifyEnabled())
        return { skipped: true };
    const ids = attestationIdsFromState(state);
    if (ids.length === 0) {
        return {
            error: "Step 2 requires verifyAttestationIds (or objectiveGateResults[].attestationId) from workflow_verify when disposeVerify is enabled. Agent-supplied passed flags are ignored.",
        };
    }
    const runId = typeof state.run_id === "string" ? state.run_id : undefined;
    const all = readAllVerifyReports();
    const reports = [];
    for (const id of ids) {
        const report = all.find((r) => r.attestationId === id);
        if (!report) {
            return { error: `Unknown or unattested verifyAttestationId: ${id}` };
        }
        // An attestation proves one run's verify; a report from another run is not evidence here.
        if (runId && report.run_id !== runId) {
            return {
                error: `verifyAttestationId ${id} belongs to run ${report.run_id}, not ${runId}. Re-run workflow_verify for this run.`,
            };
        }
        reports.push(report);
    }
    const needed = candidateIds(state);
    if (needed.length > 0) {
        for (const cid of needed) {
            const hit = reports.some((r) => r.candidate_id === cid);
            if (!hit) {
                return {
                    error: `Missing workflow_verify attestation for candidate_id: ${cid}`,
                };
            }
        }
    }
    // The run's own record counts, not only the ids the model listed (ADR-0035): an unlisted red
    // for a candidate of this run still kills that candidate.
    if (runId) {
        const listed = new Set(reports.map((r) => r.attestationId));
        const candidates = new Set(reports.map((r) => r.candidate_id).filter((c) => c !== undefined));
        for (const r of all) {
            if (r.run_id === runId &&
                !listed.has(r.attestationId) &&
                r.candidate_id !== undefined &&
                candidates.has(r.candidate_id)) {
                reports.push(r);
            }
        }
    }
    // A candidate survives only if every report for it passed: a red run outranks a green retry.
    const byCandidate = new Map();
    for (const r of reports) {
        const key = r.candidate_id ?? r.attestationId;
        byCandidate.set(key, (byCandidate.get(key) ?? true) && gatePassed(r));
    }
    const survivors = [...byCandidate].filter(([, passed]) => passed).map(([key]) => key);
    const verifyEarned = reports.length > 0;
    const acceptance = computeAcceptance({
        phasesPassed: true,
        verifyEarned,
        // Step 2 has no human gate; acceptance here is verify-earned only.
        humanEarned: false,
        accepted: survivors.length > 0,
        reasons: survivors.length === 0 ? ["zero_survivors"] : [],
    });
    return { skipped: false, survivors, reports, acceptance };
}
export function computedObjectiveGateResults(reports) {
    return reports.map((r) => ({
        candidate_id: r.candidate_id ?? r.attestationId,
        passed: gatePassed(r),
        failed_commands: gatePassed(r) ? [] : [r.commandId ?? r.argv.join(" ")],
        attestationId: r.attestationId,
    }));
}
