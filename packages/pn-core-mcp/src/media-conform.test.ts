import { afterEach, describe, expect, it, vi } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { delimiter, join } from "path";
import {
  conformFindings,
  measureOutput,
  parseEbur128,
  parseMediaContract,
  type ProbeResult,
} from "./media-conform.js";

const probe: ProbeResult = {
  streams: [
    {
      codec_type: "video",
      codec_name: "h264",
      width: 1920,
      height: 1080,
      avg_frame_rate: "24/1",
      nb_read_packets: "48",
    },
    { codec_type: "audio", codec_name: "aac", channels: 2 },
  ],
  format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "2.000000" },
};

const EBUR128 = `[Parsed_ebur128_0 @ 0x1] Summary:

  Integrated loudness:
    I:         -23.4 LUFS
    Threshold: -33.4 LUFS

  True peak:
    Peak:       -1.5 dBFS
`;

describe("parseMediaContract", () => {
  it("accepts outputs with at least one property and normalizes text", () => {
    const c = parseMediaContract({
      outputs: [{ path: "a.mp4", width: 1920, videoCodec: " H264 " }],
    });
    expect(c).toEqual({ outputs: [{ path: "a.mp4", width: 1920, videoCodec: "h264" }] });
  });

  it("refuses missing outputs, paths, duplicates, bad types and empty specs", () => {
    const err = (v: unknown) => (parseMediaContract(v) as { error: string }).error;
    expect(err(undefined)).toMatch(/outputs must list/);
    expect(err({ outputs: [] })).toMatch(/outputs must list/);
    expect(err({ outputs: [{ width: 1 }] })).toMatch(/no path/);
    expect(
      err({
        outputs: [
          { path: "a", width: 1 },
          { path: "a", width: 1 },
        ],
      })
    ).toMatch(/twice/);
    expect(err({ outputs: [{ path: "a", width: "1920" }] })).toMatch(/must be a number/);
    expect(err({ outputs: [{ path: "a", container: "" }] })).toMatch(/non-empty string/);
    expect(err({ outputs: [{ path: "a" }] })).toMatch(/names no property/);
    const many = Array.from({ length: 65 }, (_, i) => ({ path: `f${i}`, width: 1 }));
    expect(err({ outputs: many })).toMatch(/at most 64/);
  });
});

describe("conformFindings", () => {
  const spec = {
    path: "a.mp4",
    width: 1920,
    height: 1080,
    fps: 24,
    frames: 48,
    durationSec: 2,
    videoCodec: "h264",
    container: "mp4",
    audioChannels: 2,
    audioCodec: "aac",
    integratedLufs: -23,
    truePeakDbtp: -1,
  };

  it("passes a file that meets every target within the server tolerances", () => {
    expect(conformFindings(spec, probe, parseEbur128(EBUR128))).toEqual([]);
  });

  it("names every deviation", () => {
    const f = conformFindings(
      { ...spec, width: 3840, fps: 25, frames: 50, durationSec: 3, container: "webm" },
      probe,
      { integratedLufs: -16, truePeakDbtp: 0 }
    );
    expect(f.join("\n")).toMatch(/width 1920 ≠ 3840/);
    expect(f.join("\n")).toMatch(/fps 24 ≠ 25/);
    expect(f.join("\n")).toMatch(/frames 48 ≠ 50/);
    expect(f.join("\n")).toMatch(/duration 2 s ≠ 3/);
    expect(f.join("\n")).toMatch(/container .* ≠ webm/);
    expect(f.join("\n")).toMatch(/integrated loudness -16/);
    expect(f.join("\n")).toMatch(/true peak 0 dBTP above -1/);
  });

  it("reports missing streams and unmeasured loudness", () => {
    const f = conformFindings(spec, { streams: [], format: {} }, undefined);
    expect(f).toContain("a.mp4: no video stream");
    expect(f).toContain("a.mp4: no audio stream");
    expect(conformFindings({ path: "a", integratedLufs: -23 }, probe, undefined)[0]).toMatch(
      /unmeasured/
    );
  });
});

describe("conformFindings edges", () => {
  it("falls back to r_frame_rate and nb_frames and reports unknown values", () => {
    const v = (over: Record<string, unknown>) => ({
      streams: [{ codec_type: "video", ...over }],
      format: {},
    });
    expect(
      conformFindings(
        { path: "a", fps: 25 },
        v({ avg_frame_rate: "0/0", r_frame_rate: "25/1" }),
        undefined
      )
    ).toEqual([]);
    expect(conformFindings({ path: "a", fps: 25 }, v({}), undefined)[0]).toMatch(/fps unknown/);
    expect(conformFindings({ path: "a", frames: 10 }, v({ nb_frames: "10" }), undefined)).toEqual(
      []
    );
    expect(conformFindings({ path: "a", frames: 10 }, v({}), undefined)[0]).toMatch(
      /frames unknown/
    );
    expect(conformFindings({ path: "a", durationSec: 1 }, v({}), undefined)[0]).toMatch(
      /duration unknown/
    );
    expect(conformFindings({ path: "a", container: "mp4" }, { streams: [] }, undefined)[0]).toMatch(
      /container undefined/
    );
    expect(conformFindings({ path: "a", width: 1 }, {}, undefined)).toEqual(["a: no video stream"]);
    const audio = { streams: [{ codec_type: "audio", channels: 2 }] };
    expect(conformFindings({ path: "a", truePeakDbtp: -1 }, audio, {})[0]).toMatch(/unmeasured/);
    expect(
      conformFindings({ path: "a", truePeakDbtp: -1 }, audio, { truePeakDbtp: -0.95 })
    ).toEqual([]);
  });

  it("treats a non-object output entry as one without a path", () => {
    expect(parseMediaContract({ outputs: [null] })).toEqual({
      error: "mediaContract.outputs[0] has no path.",
    });
  });
});

describe("parseEbur128", () => {
  it("reads -inf for silence", () => {
    expect(parseEbur128("Summary:\n I: -inf LUFS\n True peak:\n  Peak: -inf dBFS")).toEqual({
      integratedLufs: Number.NEGATIVE_INFINITY,
      truePeakDbtp: Number.NEGATIVE_INFINITY,
    });
  });

  it("reads integrated loudness and true peak from the summary", () => {
    expect(parseEbur128(`I: -99 LUFS\n${EBUR128}`)).toEqual({
      integratedLufs: -23.4,
      truePeakDbtp: -1.5,
    });
    expect(parseEbur128("no summary")).toEqual({});
  });
});

describe("measureOutput", () => {
  let dir: string;
  afterEach(() => {
    vi.unstubAllEnvs();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  const fakeTools = (probeJson: unknown, exit = 0) => {
    dir = mkdtempSync(join(tmpdir(), "pn-conform-"));
    const write = (name: string, body: string) => {
      const p = join(dir, name);
      writeFileSync(p, `#!/usr/bin/env node\n${body}\n`);
      chmodSync(p, 0o755);
    };
    const out = typeof probeJson === "string" ? probeJson : JSON.stringify(probeJson);
    write("ffprobe", `process.stdout.write(${JSON.stringify(out)}); process.exit(${exit});`);
    write("ffmpeg", `process.stderr.write(${JSON.stringify(EBUR128)});`);
    vi.stubEnv("PATH", `${dir}${delimiter}${process.env.PATH ?? ""}`);
  };

  it("measures with ffprobe and ebur128", async () => {
    fakeTools(probe);
    const ok = await measureOutput(
      { path: "a.mp4", width: 1920, integratedLufs: -23 },
      join(dir, "a.mp4"),
      dir
    );
    expect(ok).toEqual({ findings: [] });
    const off = await measureOutput({ path: "a.mp4", height: 720 }, join(dir, "a.mp4"), dir);
    expect(off.findings[0]).toMatch(/height 1080 ≠ 720/);
  });

  it("counts packets for a frame target and reports a failing ebur128 or a missing tool", async () => {
    fakeTools({ streams: [{ codec_type: "video", nb_read_packets: "48" }] });
    expect(await measureOutput({ path: "a", frames: 48 }, "x", dir)).toEqual({ findings: [] });
    writeFileSync(join(dir, "ffmpeg"), "#!/usr/bin/env node\nprocess.exit(3);\n");
    const r = await measureOutput({ path: "a", integratedLufs: -23 }, "x", dir);
    expect(r.findings[0]).toMatch(/ebur128 failed \(exit 3\)/);
    const empty = mkdtempSync(join(tmpdir(), "pn-empty-"));
    vi.stubEnv("PATH", empty);
    const missing = await measureOutput({ path: "a", width: 1 }, "x", dir);
    expect(missing.error).toBe("ENOENT");
    rmSync(empty, { recursive: true, force: true });
  });

  it("turns a failing or garbled ffprobe into a finding", async () => {
    fakeTools(probe, 1);
    expect((await measureOutput({ path: "a", width: 1 }, "x", dir)).findings[0]).toMatch(
      /ffprobe failed/
    );
    rmSync(dir, { recursive: true, force: true });
    fakeTools("not json");
    expect((await measureOutput({ path: "a", width: 1 }, "x", dir)).findings[0]).toMatch(
      /not JSON/
    );
  });
});
