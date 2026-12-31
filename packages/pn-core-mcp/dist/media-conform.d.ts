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
export type MediaOutputSpec = {
    path: string;
    width?: number;
    height?: number;
    fps?: number;
    durationSec?: number;
    frames?: number;
    videoCodec?: string;
    container?: string;
    audioChannels?: number;
    audioCodec?: string;
    integratedLufs?: number;
    truePeakDbtp?: number;
};
export type MediaContract = {
    outputs: MediaOutputSpec[];
};
/** Server tolerances. Exact fields (sizes, codecs, channels, frames) have none. */
export declare const CONFORM_TOLERANCE: {
    readonly fps: 0.01;
    readonly durationSec: 0.05;
    /** Integrated loudness, in LU either side of the target. */
    readonly integratedLufs: 1;
    /** True peak may not exceed the ceiling by more than this, in dB. */
    readonly truePeakDb: 0.1;
};
export declare const CONFORM_TIMEOUT_MS = 300000;
export declare const CONFORM_OUTPUT_CAP = 8192;
/** The contract in `value`, or why it is not one. */
export declare function parseMediaContract(value: unknown): MediaContract | {
    error: string;
};
export type ProbeStream = {
    codec_type?: string;
    codec_name?: string;
    width?: number;
    height?: number;
    avg_frame_rate?: string;
    r_frame_rate?: string;
    channels?: number;
    nb_read_packets?: string;
    nb_frames?: string;
};
export type ProbeResult = {
    streams?: ProbeStream[];
    format?: {
        format_name?: string;
        duration?: string;
    };
};
export type Loudness = {
    integratedLufs?: number;
    truePeakDbtp?: number;
};
/** Findings for one output: every property the contract states that the file does not meet. */
export declare function conformFindings(spec: MediaOutputSpec, probe: ProbeResult, loudness: Loudness | undefined): string[];
/** The summary values of ffmpeg's ebur128 filter output (stderr), or undefined. */
export declare function parseEbur128(stderr: string): Loudness;
/** Measure one file. Paths are absolute and inside the workspace; the caller checks that. */
export declare function measureOutput(spec: MediaOutputSpec, absPath: string, cwd: string): Promise<{
    findings: string[];
    error?: string;
}>;
