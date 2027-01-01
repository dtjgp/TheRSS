import { describe, expect, it } from 'vitest'
import { dismissedCopy, withDismissed } from './today'

describe('the summary of an edition with dismissed papers', () => {
  it('keeps the facts of the report and adds the number', () => {
    expect(withDismissed('扫描 18 篇，入选 2 篇', 1)).toBe('扫描 18 篇，入选 2 篇，已忽略 1 篇')
  })
  it('is not changed without one', () => {
    expect(withDismissed('扫描 18 篇，入选 2 篇', 0)).toBe('扫描 18 篇，入选 2 篇')
    expect(withDismissed('', 0)).toBe('')
  })
  it('names only the number when the report has none', () => {
    expect(withDismissed('', 2)).toBe('已忽略 2 篇')
  })
})

it('says where dismissed papers can be restored', () => {
  expect(dismissedCopy.edition).toEqual({
    heading: '这一期的论文都已忽略',
    text: '可在资料库的“已忽略”中恢复。'
  })
  expect(dismissedCopy.identified).toEqual({
    heading: '已识别的论文都已忽略',
    text: '可在资料库的“已忽略”中恢复。'
  })
  expect(dismissedCopy.openPaper).toBe('这篇论文已忽略。')
})
