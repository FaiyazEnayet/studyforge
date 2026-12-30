import assert from "node:assert/strict";
import test from "node:test";
import { diagnoseSchedule } from "../src/diagnostics/diagnostics.js";
import type { DiagnoseOptions, ScheduledBlock } from "../src/core/types.js";

interface ParityCase {
  name: string;
  options: DiagnoseOptions;
  blocks: ScheduledBlock[];
  expected: {
    nBlocks: number;
    totalMinutes: number;
    activeDays: number;
    maxDailyMinutes: number;
    dailyLoadCv: number;
    isClean: boolean;
    issues: Array<{
      kind: string;
      severity: string;
      dayIndex: number;
      blockIds: string[];
      detail: string;
    }>;
  };
}

const PYTHON_PARITY_CASES: readonly ParityCase[] = [
  {
    "name": "clean_balanced",
    "options": {
      "maxConsecutiveMinutes": 120,
      "minBreakMinutes": 10,
      "minDeadlineBufferDays": 1
    },
    "blocks": [
      {
        "blockId": "b1",
        "topicId": "t1",
        "dayIndex": 0,
        "startMinute": 540,
        "endMinute": 600,
        "deadlineDay": 5
      },
      {
        "blockId": "b2",
        "topicId": "t2",
        "dayIndex": 0,
        "startMinute": 615,
        "endMinute": 675,
        "deadlineDay": 5
      },
      {
        "blockId": "b3",
        "topicId": "t1",
        "dayIndex": 1,
        "startMinute": 540,
        "endMinute": 600,
        "deadlineDay": 5
      },
      {
        "blockId": "b4",
        "topicId": "t3",
        "dayIndex": 1,
        "startMinute": 615,
        "endMinute": 675,
        "deadlineDay": 5
      }
    ],
    "expected": {
      "nBlocks": 4,
      "totalMinutes": 240,
      "activeDays": 2,
      "maxDailyMinutes": 120,
      "dailyLoadCv": 0.0,
      "isClean": true,
      "issues": []
    }
  },
  {
    "name": "overlap_fatigue_deadlines",
    "options": {
      "maxConsecutiveMinutes": 90,
      "minBreakMinutes": 15,
      "minDeadlineBufferDays": 2
    },
    "blocks": [
      {
        "blockId": "a1",
        "topicId": "t1",
        "dayIndex": 0,
        "startMinute": 540,
        "endMinute": 600,
        "deadlineDay": 1
      },
      {
        "blockId": "a2",
        "topicId": "t2",
        "dayIndex": 0,
        "startMinute": 580,
        "endMinute": 640,
        "deadlineDay": 2
      },
      {
        "blockId": "a3",
        "topicId": "t3",
        "dayIndex": 0,
        "startMinute": 650,
        "endMinute": 700,
        "deadlineDay": 0
      },
      {
        "blockId": "a4",
        "topicId": "t1",
        "dayIndex": 2,
        "startMinute": 540,
        "endMinute": 660,
        "deadlineDay": 1
      }
    ],
    "expected": {
      "nBlocks": 4,
      "totalMinutes": 290,
      "activeDays": 2,
      "maxDailyMinutes": 170,
      "dailyLoadCv": 0.1724137931034483,
      "isClean": false,
      "issues": [
        {
          "kind": "overlap",
          "severity": "error",
          "dayIndex": 0,
          "blockIds": [
            "a1",
            "a2"
          ],
          "detail": "Overlap between a1 and a2 on day 0."
        },
        {
          "kind": "missed_deadline",
          "severity": "error",
          "dayIndex": 2,
          "blockIds": [
            "a4"
          ],
          "detail": "Scheduled on day 2 after deadline day 1."
        },
        {
          "kind": "fatigue_run",
          "severity": "warning",
          "dayIndex": 0,
          "blockIds": [
            "a1",
            "a2",
            "a3"
          ],
          "detail": "Run of 170 min exceeds limit of 90 min."
        },
        {
          "kind": "tight_deadline",
          "severity": "warning",
          "dayIndex": 0,
          "blockIds": [
            "a1"
          ],
          "detail": "Slack of 1 day(s) is below buffer of 2."
        },
        {
          "kind": "tight_deadline",
          "severity": "warning",
          "dayIndex": 0,
          "blockIds": [
            "a3"
          ],
          "detail": "Slack of 0 day(s) is below buffer of 2."
        },
        {
          "kind": "fatigue_run",
          "severity": "warning",
          "dayIndex": 2,
          "blockIds": [
            "a4"
          ],
          "detail": "Run of 120 min exceeds limit of 90 min."
        }
      ]
    }
  },
  {
    "name": "exact_boundary_break",
    "options": {
      "maxConsecutiveMinutes": 120,
      "minBreakMinutes": 10,
      "minDeadlineBufferDays": 1
    },
    "blocks": [
      {
        "blockId": "e1",
        "topicId": "t1",
        "dayIndex": 0,
        "startMinute": 540,
        "endMinute": 600,
        "deadlineDay": 1
      },
      {
        "blockId": "e2",
        "topicId": "t2",
        "dayIndex": 0,
        "startMinute": 610,
        "endMinute": 670
      },
      {
        "blockId": "e3",
        "topicId": "t3",
        "dayIndex": 0,
        "startMinute": 679,
        "endMinute": 739,
        "deadlineDay": 3
      },
      {
        "blockId": "e4",
        "topicId": "t4",
        "dayIndex": 0,
        "startMinute": 740,
        "endMinute": 800,
        "deadlineDay": 3
      }
    ],
    "expected": {
      "nBlocks": 4,
      "totalMinutes": 240,
      "activeDays": 1,
      "maxDailyMinutes": 240,
      "dailyLoadCv": 0.0,
      "isClean": false,
      "issues": [
        {
          "kind": "fatigue_run",
          "severity": "warning",
          "dayIndex": 0,
          "blockIds": [
            "e2",
            "e3",
            "e4"
          ],
          "detail": "Run of 180 min exceeds limit of 120 min."
        }
      ]
    }
  },
  {
    "name": "triple_overlap_and_imbalance",
    "options": {
      "maxConsecutiveMinutes": 60,
      "minBreakMinutes": 10,
      "minDeadlineBufferDays": 1
    },
    "blocks": [
      {
        "blockId": "x1",
        "topicId": "t1",
        "dayIndex": 0,
        "startMinute": 480,
        "endMinute": 600,
        "deadlineDay": 4
      },
      {
        "blockId": "x2",
        "topicId": "t2",
        "dayIndex": 0,
        "startMinute": 510,
        "endMinute": 570,
        "deadlineDay": 4
      },
      {
        "blockId": "x3",
        "topicId": "t3",
        "dayIndex": 0,
        "startMinute": 540,
        "endMinute": 630,
        "deadlineDay": 4
      },
      {
        "blockId": "x4",
        "topicId": "t4",
        "dayIndex": 3,
        "startMinute": 600,
        "endMinute": 630,
        "deadlineDay": 4
      }
    ],
    "expected": {
      "nBlocks": 4,
      "totalMinutes": 300,
      "activeDays": 2,
      "maxDailyMinutes": 270,
      "dailyLoadCv": 0.8,
      "isClean": false,
      "issues": [
        {
          "kind": "overlap",
          "severity": "error",
          "dayIndex": 0,
          "blockIds": [
            "x1",
            "x2"
          ],
          "detail": "Overlap between x1 and x2 on day 0."
        },
        {
          "kind": "overlap",
          "severity": "error",
          "dayIndex": 0,
          "blockIds": [
            "x1",
            "x3"
          ],
          "detail": "Overlap between x1 and x3 on day 0."
        },
        {
          "kind": "overlap",
          "severity": "error",
          "dayIndex": 0,
          "blockIds": [
            "x2",
            "x3"
          ],
          "detail": "Overlap between x2 and x3 on day 0."
        },
        {
          "kind": "fatigue_run",
          "severity": "warning",
          "dayIndex": 0,
          "blockIds": [
            "x1",
            "x2",
            "x3"
          ],
          "detail": "Run of 270 min exceeds limit of 60 min."
        }
      ]
    }
  },
  {
    "name": "single_block",
    "options": {
      "maxConsecutiveMinutes": 120,
      "minBreakMinutes": 10,
      "minDeadlineBufferDays": 1
    },
    "blocks": [
      {
        "blockId": "only",
        "topicId": "solo",
        "dayIndex": 0,
        "startMinute": 0,
        "endMinute": 45,
        "deadlineDay": 10
      }
    ],
    "expected": {
      "nBlocks": 1,
      "totalMinutes": 45,
      "activeDays": 1,
      "maxDailyMinutes": 45,
      "dailyLoadCv": 0.0,
      "isClean": true,
      "issues": []
    }
  },
  {
    "name": "empty_schedule",
    "options": {
      "maxConsecutiveMinutes": 120,
      "minBreakMinutes": 10,
      "minDeadlineBufferDays": 1
    },
    "blocks": [],
    "expected": {
      "nBlocks": 0,
      "totalMinutes": 0,
      "activeDays": 0,
      "maxDailyMinutes": 0,
      "dailyLoadCv": 0.0,
      "isClean": true,
      "issues": []
    }
  },
  {
    "name": "zero_break_back_to_back",
    "options": {
      "maxConsecutiveMinutes": 75,
      "minBreakMinutes": 0,
      "minDeadlineBufferDays": 0
    },
    "blocks": [
      {
        "blockId": "z1",
        "topicId": "t1",
        "dayIndex": 0,
        "startMinute": 540,
        "endMinute": 580,
        "deadlineDay": 0
      },
      {
        "blockId": "z2",
        "topicId": "t2",
        "dayIndex": 0,
        "startMinute": 580,
        "endMinute": 620,
        "deadlineDay": 0
      },
      {
        "blockId": "z3",
        "topicId": "t3",
        "dayIndex": 0,
        "startMinute": 620,
        "endMinute": 660,
        "deadlineDay": 0
      }
    ],
    "expected": {
      "nBlocks": 3,
      "totalMinutes": 120,
      "activeDays": 1,
      "maxDailyMinutes": 120,
      "dailyLoadCv": 0.0,
      "isClean": true,
      "issues": []
    }
  },
  {
    "name": "unsorted_input_multi_day",
    "options": {
      "maxConsecutiveMinutes": 100,
      "minBreakMinutes": 10,
      "minDeadlineBufferDays": 2
    },
    "blocks": [
      {
        "blockId": "u4",
        "topicId": "t4",
        "dayIndex": 5,
        "startMinute": 900,
        "endMinute": 960,
        "deadlineDay": 4
      },
      {
        "blockId": "u2",
        "topicId": "t2",
        "dayIndex": 2,
        "startMinute": 600,
        "endMinute": 660,
        "deadlineDay": 3
      },
      {
        "blockId": "u1",
        "topicId": "t1",
        "dayIndex": 2,
        "startMinute": 540,
        "endMinute": 595,
        "deadlineDay": 5
      },
      {
        "blockId": "u3",
        "topicId": "t3",
        "dayIndex": 0,
        "startMinute": 480,
        "endMinute": 530,
        "deadlineDay": 2
      }
    ],
    "expected": {
      "nBlocks": 4,
      "totalMinutes": 225,
      "activeDays": 3,
      "maxDailyMinutes": 115,
      "dailyLoadCv": 0.38103173776627214,
      "isClean": false,
      "issues": [
        {
          "kind": "missed_deadline",
          "severity": "error",
          "dayIndex": 5,
          "blockIds": [
            "u4"
          ],
          "detail": "Scheduled on day 5 after deadline day 4."
        },
        {
          "kind": "fatigue_run",
          "severity": "warning",
          "dayIndex": 2,
          "blockIds": [
            "u1",
            "u2"
          ],
          "detail": "Run of 115 min exceeds limit of 100 min."
        },
        {
          "kind": "tight_deadline",
          "severity": "warning",
          "dayIndex": 2,
          "blockIds": [
            "u2"
          ],
          "detail": "Slack of 1 day(s) is below buffer of 2."
        }
      ]
    }
  }
];

for (const tc of PYTHON_PARITY_CASES) {
  test(`diagnoseSchedule parity with Python: ${tc.name}`, () => {
    const actual = diagnoseSchedule(tc.blocks, tc.options);
    assert.equal(actual.nBlocks, tc.expected.nBlocks);
    assert.equal(actual.totalMinutes, tc.expected.totalMinutes);
    assert.equal(actual.activeDays, tc.expected.activeDays);
    assert.equal(actual.maxDailyMinutes, tc.expected.maxDailyMinutes);
    assert.equal(actual.isClean, tc.expected.isClean);
    assert.ok(
      Math.abs(actual.dailyLoadCv - tc.expected.dailyLoadCv) < 1e-12,
      `dailyLoadCv mismatch: ${actual.dailyLoadCv} vs ${tc.expected.dailyLoadCv}`,
    );
    assert.deepEqual(actual.issues, tc.expected.issues);
  });
}
