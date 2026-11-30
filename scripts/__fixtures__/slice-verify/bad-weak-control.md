---
program: level-art-2026-11-30
slice: S2
date: 2026-11-30
checker:
  kind: task
  task_id: review-s2
verify:
  - check: frame time at 400 instances
    value: 14.2
    limit: <= 16.7
    unit: ms
    control: 4000 instances
    control_result: passed
  - check: draw calls
    value: 900
    limit: <= 800
    control: 10x instances
    control_result: failed
  - check: lightmap texel density
    value: 12
    limit: about 12
    control: none
    control_result: failed
  - check: atlas size
    value: 3.1
    limit: < 4
  - cmd: npm test
    exit: 0
    control: mutate src/score.ts
    control_exit: 0
user_continue:
  at: 2026-11-30T12:00:00Z
---
