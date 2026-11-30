---
program: level-art-2026-11-30
slice: S1
date: 2026-11-30
checker:
  kind: task
  task_id: review-s1
  artifact: docs/audits/checker-2026-11-30-s1.md
verify:
  - check: frame time at 400 instances
    value: 14.2
    limit: <= 16.7
    unit: ms
    control: 4000 instances
    control_result: failed
  - check: atlas size
    value: 3.1
    limit: < 4
    unit: MiB
    control: uncompressed atlas
    control_result: failed
  - cmd: node tools/check-import.mjs assets/level1.glb
    exit: 0
    control: assets/broken-skin.glb
    control_exit: 1
user_continue:
  at: 2026-11-30T12:00:00Z
---

### Acceptance

| Criterion | Status | Evidence |
|-----------|--------|----------|
| S1-1 frame budget | PASS | verify[0] |
