/**
 * Media conform check (WR-42 part 2, ADR-0039).
 *
 * The plan confirms a media contract: every delivered file with the properties it must have
 * (resolution, frame rate, duration, codecs, audio channels, loudness). workflow_verify with
 * commandId "media_conform" reads the contract file, refuses it unless a gate of this run approved
 * exactly that contract (ADR-0038), and measures each file with ffprobe and ffmpeg's ebur128
 * filter. Tolerances are server constants; the model sets targets, never the margin.
 *
 * What this checks is measurable conformance. Look, pacing, score and mix stay with the person.
 */
import { execFile } from "child_process";
/** Server tolerances. Exact fields (sizes, codecs, channels, frames) have none. */
export const CONFORM_TOLERANCE = {
    fps: 0.01,
    durationSec: 0.05,
    /** Integrated loudness, in LU either side of the target. */
    integratedLufs: 1,
    /** True peak may not exceed the ceiling by more than this, in dB. */
    truePeakDb: 0.1,
};
export const CONFORM_TIMEOUT_MS = 300_000;
export const CONFORM_OUTPUT_CAP = 8192;
const MAX_OUTPUTS = 64;
const NUMERIC = [
    "width",
    "height",
    "fps",
    "durationSec",
    "frames",
    "audioChannels",
    "integratedLufs",
    "truePeakDbtp",
];
const TEXT = ["videoCodec", "container", "audioCodec"];
/** The contract in `value`, or why it is not one. */
export function parseMediaContract(value) {
    const outputs = value && typeof value === "object" && !Array.isArray(value)
        ? value.outputs
        : undefined;
    if (!Array.isArray(outputs) || outputs.length === 0) {
        return {
            error: "mediaContract.outputs must list every delivered file: [{ path, width?, height?, fps?, durationSec?, frames?, videoCodec?, container?, audioChannels?, audioCodec?, integratedLufs?, truePeakDbtp? }].",
        };
    }
    if (outputs.length > MAX_OUTPUTS) {
        return { error: `mediaContract.outputs takes at most ${MAX_OUTPUTS} files.` };
    }
    const out = [];
    const seen = new Set();
    for (const [i, raw] of outputs.entries()) {
        const o = (raw && typeof raw === "object" ? raw : {});
        const path = typeof o.path === "string" ? o.path.trim() : "";
        if (!path)
            return { error: `mediaContract.outputs[${i}] has no path.` };
        if (seen.has(path))
            return { error: `mediaContract.outputs lists ${path} twice.` };
        seen.add(path);
        const spec = { path };
        for (const k of NUMERIC) {
            if (o[k] === undefined)
                continue;
            if (typeof o[k] !== "number" || !Number.isFinite(o[k])) {
                return { error: `mediaContract.outputs[${i}].${k} must be a number.` };
            }
            spec[k] = o[k];
        }
        for (const k of TEXT) {
            if (o[k] === undefined)
                continue;
            if (typeof o[k] !== "string" || o[k].trim() === "") {
                return { error: `mediaContract.outputs[${i}].${k} must be a non-empty string.` };
            }
            spec[k] = o[k].trim().toLowerCase();
        }
        if (Object.keys(spec).length === 1) {
            return {
                error: `mediaContract.outputs[${i}] (${path}) names no property to check. State at least one, such as width and height.`,
            };
        }
        out.push(spec);
    }
    return { outputs: out };
}
function rate(r) {
    if (!r)
        return undefined;
    const [n, d] = r.split("/").map(Number);
    if (!Number.isFinite(n) || !d || !Number.isFinite(d))
        return undefined;
    return n / d;
}
/** Findings for one output: every property the contract states that the file does not meet. */
export function conformFindings(spec, probe, loudness) {
    const f = [];
    const streams = probe.streams ?? [];
    const video = streams.find((s) => s.codec_type === "video");
    const audio = streams.find((s) => s.codec_type === "audio");
    const need = (cond, msg) => {
        if (!cond)
            f.push(`${spec.path}: ${msg}`);
    };
    const wantsVideo = spec.width !== undefined ||
        spec.height !== undefined ||
        spec.fps !== undefined ||
        spec.frames !== undefined ||
        spec.videoCodec !== undefined;
    if (wantsVideo && !video)
        f.push(`${spec.path}: no video stream`);
    if (video) {
        if (spec.width !== undefined)
            need(video.width === spec.width, `width ${video.width} ≠ ${spec.width}`);
        if (spec.height !== undefined) {
            need(video.height === spec.height, `height ${video.height} ≠ ${spec.height}`);
        }
        if (spec.fps !== undefined) {
            const fps = rate(video.avg_frame_rate) ?? rate(video.r_frame_rate);
            need(fps !== undefined && Math.abs(fps - spec.fps) <= CONFORM_TOLERANCE.fps, `fps ${fps ?? "unknown"} ≠ ${spec.fps}`);
        }
        if (spec.frames !== undefined) {
            const frames = Number(video.nb_read_packets ?? video.nb_frames);
            need(frames === spec.frames, `frames ${Number.isFinite(frames) ? frames : "unknown"} ≠ ${spec.frames}`);
        }
        if (spec.videoCodec !== undefined) {
            need(video.codec_name === spec.videoCodec, `video codec ${video.codec_name} ≠ ${spec.videoCodec}`);
        }
    }
    const wantsAudio = spec.audioChannels !== undefined ||
        spec.audioCodec !== undefined ||
        spec.integratedLufs !== undefined ||
        spec.truePeakDbtp !== undefined;
    if (wantsAudio && !audio)
        f.push(`${spec.path}: no audio stream`);
    if (audio) {
        if (spec.audioChannels !== undefined) {
            need(audio.channels === spec.audioChannels, `audio channels ${audio.channels} ≠ ${spec.audioChannels}`);
        }
        if (spec.audioCodec !== undefined) {
            need(audio.codec_name === spec.audioCodec, `audio codec ${audio.codec_name} ≠ ${spec.audioCodec}`);
        }
        if (spec.integratedLufs !== undefined) {
            const i = loudness?.integratedLufs;
            need(i !== undefined && Math.abs(i - spec.integratedLufs) <= CONFORM_TOLERANCE.integratedLufs, `integrated loudness ${i ?? "unmeasured"} LUFS ≠ ${spec.integratedLufs} ±${CONFORM_TOLERANCE.integratedLufs}`);
        }
        if (spec.truePeakDbtp !== undefined) {
            const p = loudness?.truePeakDbtp;
            need(p !== undefined && p <= spec.truePeakDbtp + CONFORM_TOLERANCE.truePeakDb, `true peak ${p ?? "unmeasured"} dBTP above ${spec.truePeakDbtp}`);
        }
    }
    if (spec.durationSec !== undefined) {
        const d = Number(probe.format?.duration);
        need(Number.isFinite(d) && Math.abs(d - spec.durationSec) <= CONFORM_TOLERANCE.durationSec, `duration ${Number.isFinite(d) ? d : "unknown"} s ≠ ${spec.durationSec}`);
    }
    if (spec.container !== undefined) {
        const names = (probe.format?.format_name ?? "").split(",");
        need(names.includes(spec.container), `container ${probe.format?.format_name} ≠ ${spec.container}`);
    }
    return f;
}
/** The summary values of ffmpeg's ebur128 filter output (stderr), or undefined. */
export function parseEbur128(stderr) {
    const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
    const i = /\bI:\s*(-?[\d.]+|-inf)\s*LUFS/.exec(summary);
    const p = /True peak:\s*\n\s*Peak:\s*(-?[\d.]+|-inf)\s*dBFS/.exec(summary);
    const num = (m) => m ? (m[1] === "-inf" ? Number.NEGATIVE_INFINITY : Number(m[1])) : undefined;
    return {
        ...(i ? { integratedLufs: num(i) } : {}),
        ...(p ? { truePeakDbtp: num(p) } : {}),
    };
}
function run(file, args, cwd) {
    return new Promise((resolve) => {
        execFile(file, args, { cwd, timeout: CONFORM_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
            const e = err;
            resolve({
                code: e ? (typeof e.code === "number" ? e.code : null) : 0,
                stdout: String(stdout),
                stderr: String(stderr),
                ...(e && typeof e.code !== "number" ? { error: String(e.code ?? e.message) } : {}),
            });
        });
    });
}
/** Measure one file. Paths are absolute and inside the workspace; the caller checks that. */
export async function measureOutput(spec, absPath, cwd) {
    const probeArgs = ["-v", "error", "-print_format", "json", "-show_format", "-show_streams"];
    if (spec.frames !== undefined)
        probeArgs.push("-count_packets");
    const probe = await run("ffprobe", [...probeArgs, absPath], cwd);
    if (probe.error || probe.code !== 0) {
        return {
            findings: [`${spec.path}: ffprobe failed (${probe.error ?? `exit ${probe.code}`})`],
            error: probe.error,
        };
    }
    let parsed;
    try {
        parsed = JSON.parse(probe.stdout);
    }
    catch {
        return { findings: [`${spec.path}: ffprobe output is not JSON`] };
    }
    let loudness;
    if (spec.integratedLufs !== undefined || spec.truePeakDbtp !== undefined) {
        const lr = await run("ffmpeg", [
            "-hide_banner",
            "-nostats",
            "-i",
            absPath,
            "-filter_complex",
            "ebur128=peak=true",
            "-f",
            "null",
            "-",
        ], cwd);
        if (lr.error || lr.code !== 0) {
            return {
                findings: [`${spec.path}: ffmpeg ebur128 failed (${lr.error ?? `exit ${lr.code}`})`],
                error: lr.error,
            };
        }
        loudness = parseEbur128(lr.stderr);
    }
    return { findings: conformFindings(spec, parsed, loudness) };
}
