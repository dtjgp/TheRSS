import { describe, expect, it } from 'vitest'
import { UI_LANGUAGES } from '../shared/unifiedSettings'
import { leaveQuestion, systemTexts, trialTexts } from './systemTexts'

const textsOf = (value: unknown): readonly string[] =>
  typeof value === 'string' ? [value] : Object.values(value as object).flatMap(textsOf)
/** Names of products, files and formats that stay as they are. */
const NAMES = /TheRSS|Inbox|PDF|log\.md/gu

describe('the words of the main process', () => {
  const placesOf = (value: unknown): unknown =>
    typeof value === 'string'
      ? 'text'
      : Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, placesOf(v)]))

  const question = {
    ...{ title: 'text', message: 'text', detail: 'text', buttons: { 0: 'text', 1: 'text' } }
  }
  const PLACES = {
    ...{ confirmPromotion: question, confirmInboxCapture: question },
    ...{ chooseWikiFolder: 'text', chooseReportFolder: 'text' }
  }

  it('are only the two questions and the two folder titles, and none is from before (Z2)', () => {
    for (const language of UI_LANGUAGES) {
      const texts = systemTexts(language)
      expect(placesOf(texts)).toEqual(PLACES)
      for (const text of textsOf(texts))
        expect(text).not.toMatch(/llm-wiki|Discard unsaved settings|Write the previewed/u)
    }
  })

  it('are Chinese (Z1)', () => {
    for (const text of textsOf(systemTexts('zh'))) {
      expect(text).toMatch(/\p{Script=Han}/u)
      expect(text.replace(NAMES, '')).not.toMatch(/[A-Za-z]/u)
    }
  })

  it('are English, with the agreed names (LA9)', () => {
    const english = systemTexts('en')
    for (const text of textsOf(english)) expect(text).not.toMatch(/\p{Script=Han}/u)
    expect(english.confirmPromotion.buttons).toEqual(['Cancel', 'Add to knowledge base'])
    expect(english.confirmInboxCapture.buttons).toEqual(['Cancel', 'Capture to Inbox'])
  })

  it('say in both languages that a trial opens nothing', () => {
    expect(trialTexts('zh').notOpened).toBe('试用中不打开外部内容')
    expect(trialTexts('zh').shared('甲', 'https://example.org/')).toBe(
      '分享：甲\nhttps://example.org/'
    )
    const { title, notOpened, shared } = trialTexts('en')
    for (const text of [title, notOpened, shared('Paper', 'https://example.org/')])
      expect(text).toMatch(/^[\x20-\x7E\n]+$/u)
  })
})

describe('the question before content is lost (Q1)', () => {
  const NOTHING = { notes: false, settings: false, saving: false }
  const EXPLANATION =
    '没有提交的内容会丢失。已经提交的保存不会撤销，已经确认的知识库写入会继续完成。'

  it.each([
    [{ notes: true }, ['摘记']],
    [{ settings: true }, ['设置中的修改']],
    [{ saving: true }, ['还没有完成的保存或分析']],
    [
      { notes: true, settings: true, saving: true },
      ['摘记', '设置中的修改', '还没有完成的保存或分析']
    ]
  ])('has a line for each kind of %o and no number', (unsaved, lines) => {
    const question = leaveQuestion('close', { ...NOTHING, ...unsaved }, 'zh')
    expect(question).toEqual({
      title: '有内容还没有保存',
      message: '有内容还没有保存',
      detail: [...lines, '', EXPLANATION].join('\n'),
      buttons: ['返回', '不保存并关闭']
    })
    expect(textsOf(question).join('')).not.toMatch(/\d/u)
  })

  it('says that the application quits', () => {
    expect(leaveQuestion('quit', { ...NOTHING, notes: true }, 'zh').buttons).toEqual([
      '返回',
      '不保存并退出'
    ])
  })

  it('has the same lines in English (LA9)', () => {
    const all = { notes: true, settings: true, saving: true }
    expect(leaveQuestion('close', all, 'en')).toEqual({
      title: 'Something is not saved yet',
      message: 'Something is not saved yet',
      detail: [
        'Notes',
        'Changes to the settings',
        'A save or an analysis that is not finished',
        '',
        'What you have not submitted is lost. Saves that were sent are not undone, and confirmed writes to the knowledge base are completed.'
      ].join('\n'),
      buttons: ['Go back', 'Close without saving']
    })
    const quit = leaveQuestion('quit', { ...NOTHING, settings: true }, 'en')
    expect(quit.detail.split('\n')[0]).toBe('Changes to the settings')
    expect(quit.buttons).toEqual(['Go back', 'Quit without saving'])
  })
})
