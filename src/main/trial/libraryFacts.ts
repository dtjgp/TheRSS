/**
 * What the first library of a trial contains, for its tests. It imports nothing, so that a desktop
 * test can read it. After the merge there are exactly 150 saved works.
 */
export const TRIAL_LIBRARY = {
  /** v1 is saved and analyzed, v2 is only stored, and the reader has notes without a version. */
  versions: '2602.09001',
  /** Only the reader knows it, and it has no title anywhere. */
  untitled: '2602.09002',
  /** Dismissed as a search result and saved in the reader. */
  dismissedAndSaved: '2602.09003',
  /** 15 notes in one report folder and 12 in another one, 4 of them the same. */
  notes: '2602.09004',
  /** Saved while another report folder was open. */
  otherFolder: ['2602.09011', '2602.09012', '2602.09013'],
  project: '【模拟】边缘推理',
  /** These have one time, so that a page ends in the middle of them. */
  sameTime: '2026-12-10T08:00:00.000Z',
  sameTimeCount: 60,
  saved: 150
} as const
