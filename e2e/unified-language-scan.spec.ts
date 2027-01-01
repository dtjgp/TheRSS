import { expect, test, type Page } from '@playwright/test'
import {
  beginIn,
  FOLDER_PATH,
  scanOf,
  type Language,
  type OwnTexts
} from './support/unifiedLanguage'
import { withReading } from './support/unifiedReading'

/**
 * The scan of LA6 and LA7 itself, with the accessibility tree of the browser: it leaves out known
 * texts at their places, and nothing else of the same node or of the page (reviews R1-03, R2-01).
 * `src/windowLanguageScan.test.ts` has the same rules without a window.
 */

const PROBE = 'therss-probe'
const OWN: readonly OwnTexts[] = [
  { at: '.probe-path', is: [FOLDER_PATH] },
  { at: '.probe-own', is: ['自己的文字', '自己的服务', '自己的选项', '自己的', '标题', 'Mine'] }
]
/** Puts this into the page, looks once and says which words were found. */
async function foundIn(page: Page, language: Language, html: string): Promise<string> {
  await page.evaluate(
    ({ id, html }) => {
      document.getElementById(id)?.remove()
      const probe = document.createElement('section')
      probe.id = id
      probe.innerHTML = html
      document.body.append(probe)
    },
    { id: PROBE, html }
  )
  const { look, finish } = scanOf(page, language, OWN)
  await look('probe')
  try {
    finish()
    return ''
  } catch (error) {
    return String(error)
  }
}

test('LA6、LA7 的扫描只排除指定位置的已知文字，不排除整个节点，也不排除控件', async () => {
  test.setTimeout(60_000)
  await withReading(async ({ page }) => {
    await beginIn(page, 'en')
    // Nothing else of this page has Chinese words.
    expect(await foundIn(page, 'en', '<p>Only English</p>')).toBe('')

    const own = [
      '<p class="probe-own">自己的文字</p>',
      '<p class="probe-path">/资料/报告</p>',
      '<input class="probe-own" aria-label="Name" value="自己的服务">',
      '<textarea class="probe-own" aria-label="Text">自己的文字</textarea>',
      '<button><span class="probe-own">自己的文字</span> Choose</button>',
      '<p id="probe-text" class="probe-own">自己的文字</p><button aria-describedby="probe-text">Go</button>',
      '<select aria-label="Choice"><option class="probe-own">自己的选项</option></select>',
      '<select aria-label="Language"><option lang="zh-CN">中文</option></select>',
      '<h2 class="probe-own"><b>自己的</b> <i>标题</i></h2>'
    ]
    for (const html of own) expect(await foundIn(page, 'en', html), html).toBe('')

    const interfaceTexts: readonly (readonly [html: string, found: string])[] = [
      ['<input placeholder="未翻译">', '未翻译'],
      ['<input class="probe-own" aria-label="Name" placeholder="未翻译">', '未翻译'],
      ['<input class="probe-own" aria-label="Name" aria-placeholder="未翻译">', '未翻译'],
      ['<input class="probe-own" aria-label="旧标签" value="Mine">', '旧标签'],
      ['<input class="probe-own" aria-label="Name" title="旧标签">', '旧标签'],
      ['<input class="probe-own" aria-label="Name" value="未知的值">', '未知的值'],
      ['<div hidden><input aria-label="Name" value="未知的值"></div>', '未知的值'],
      ['<button><span class="probe-own">自己的文字</span> 选择</button>', '选择'],
      ['<p class="probe-own">自己的</p><button>自己的</button>', '自己的'],
      ['<p class="probe-path">默认位置</p>', '默认位置'],
      ['<button class="probe-path">/重试</button>', '/重试'],
      ['<div class="probe-own"><b>自己的</b><button>重试</button></div>', '重试'],
      ['<select><option lang="zh-CN">中文 消息未翻译</option></select>', '消息未翻译'],
      // Only the tree knows this name: a style writes it.
      [
        `<style>#${PROBE} button::before { content: '样式中的字' }</style><button>Go</button>`,
        '样式中的字'
      ]
    ]
    for (const [html, found] of interfaceTexts)
      expect(await foundIn(page, 'en', html), html).toContain(found)

    await beginIn(page, 'zh')
    // The papers of this folder have English titles, so only the word itself is looked for.
    expect(await foundIn(page, 'zh', '<p>这是旧版“Today”功能返回的数量</p>')).not.toContain('Today')
    expect(await foundIn(page, 'zh', '<button>Today</button>')).toContain('Today')
  })
})
