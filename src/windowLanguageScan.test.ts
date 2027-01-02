// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { FOLDER_PATH, scanOf, type Language, type OwnTexts } from '../e2e/support/unifiedLanguage'
import { TRIAL, TRIAL_OWN } from '../e2e/support/unifiedLanguageContent'
import { TRIAL_PLAN } from './main/trial/syntheticResults'

/**
 * The scan of the window tests finds a text of the other language, and leaves out only known texts
 * at their places (reviews R1-03, R2-01 and R2-04). The document is real here; the accessibility
 * tree is written by hand. `unified-language-scan.spec.ts` checks the same with a browser.
 */

vi.mock('@playwright/test', async () => ({ expect: (await import('vitest')).expect }))

/** A node of the accessibility tree. `of` finds its element. */
interface TreeNode {
  readonly of: string
  readonly role: string
  readonly name?: string
  readonly description?: string
  readonly value?: string
}

/** Answers what the scan asks a page: its document, the numbers of its nodes and its tree. */
function pageOf(html: string, tree: readonly TreeNode[]) {
  document.body.innerHTML = `${'<p>123</p>'.repeat(22)}<main>${html}</main>`
  const numbers = new Map<Node, number>()
  const numbered = (node: Node): object => {
    numbers.set(node, numbers.size + 1)
    const number = numbers.get(node)!
    const isField = node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement
    return {
      ...{ nodeId: number, backendNodeId: number + 10_000, nodeType: node.nodeType },
      ...{ localName: node instanceof Element ? node.localName : '' },
      nodeValue: node.nodeValue ?? '',
      // A browser has the value of a field as a text inside it.
      shadowRoots: isField ? [numbered(document.createTextNode(node.value))] : [],
      attributes:
        node instanceof Element
          ? [...node.attributes].flatMap(({ name, value }) => [name, value])
          : [],
      children: [...node.childNodes].map(numbered)
    }
  }
  const root = numbered(document)
  const answers: Record<string, (given: { selector: string }) => object> = {
    'DOM.getDocument': () => ({ root }),
    'DOM.querySelectorAll': ({ selector }) => ({
      nodeIds: [...document.querySelectorAll(selector)].map((element) => numbers.get(element))
    }),
    'Accessibility.getFullAXTree': () => ({
      nodes: tree.map(({ of, role, ...texts }) => {
        const element = document.querySelector(of)!
        const node = role === 'StaticText' ? element.firstChild! : element
        return {
          ...{ role: { value: role }, backendDOMNodeId: numbers.get(node)! + 10_000 },
          ...Object.fromEntries(Object.entries(texts).map(([name, value]) => [name, { value }]))
        }
      })
    })
  }
  return {
    context: () => ({
      newCDPSession: async () => ({
        send: async (method: string, given: { selector: string }) => answers[method]!(given),
        detach: async () => undefined
      })
    })
  }
}

type Case = readonly [
  name: string,
  language: Language,
  html: string,
  tree: readonly TreeNode[],
  isFound: boolean
]
/** What is known in these cases. */
const OWN: readonly OwnTexts[] = [
  { at: '.tr-path, .tr-setting-path', is: [FOLDER_PATH] },
  { at: '.tr-model-input', is: ['我的服务', 'Mine'] },
  { at: '.tr-source-items h4, .tr-source-items a .tr-hidden', is: ['BAAI fixture', '智源示例'] }
]
const FIELD = 'class="tr-model-input"'
const same = (of: string, role: string, name: string): readonly TreeNode[] => [{ of, role, name }]
const SOURCE_ITEM = (inside: string) =>
  `<ul class="tr-source-items"><li><h4>BAAI fixture</h4>${inside}<p><a href="#">打开原文 <span class="tr-hidden">BAAI fixture</span></a></p></li></ul>`
const CASES: readonly Case[] = [
  ['a placeholder', 'en', '<input placeholder="未翻译">', [], true],
  [
    'a placeholder of a field with a known value',
    'en',
    `<input ${FIELD} placeholder="未翻译">`,
    [],
    true
  ],
  ['its other placeholder', 'en', `<input ${FIELD} aria-placeholder="未翻译">`, [], true],
  ['its label', 'en', `<input ${FIELD} aria-label="旧标签">`, [], true],
  ['its title', 'en', `<input ${FIELD} title="旧标签">`, [], true],
  [
    'its name in the tree only',
    'en',
    `<input ${FIELD}>`,
    same('.tr-model-input', 'textbox', '旧标签'),
    true
  ],
  [
    'its description in the tree',
    'en',
    `<input ${FIELD}>`,
    [{ of: '.tr-model-input', role: 'textbox', name: 'Name', description: '旧说明' }],
    true
  ],
  [
    'what a person typed there',
    'en',
    `<input ${FIELD} aria-label="Name" value="我的服务">`,
    [{ of: '.tr-model-input', role: 'textbox', name: 'Name', value: '我的服务' }],
    false
  ],
  ['another value of the field', 'en', `<input ${FIELD} value="我的服务 未保存">`, [], true],
  [
    'a path of this Mac',
    'en',
    '<p class="tr-path">/资料/报告</p>',
    same('.tr-path', 'StaticText', '/资料/报告'),
    false
  ],
  ['words where a path can stand', 'en', '<p class="tr-setting-path">默认位置</p>', [], true],
  [
    'words where a path can stand',
    'zh',
    '<p class="tr-setting-path">No knowledge base chosen</p>',
    [],
    true
  ],
  ['words behind a path', 'en', '<p class="tr-path">/资料/报告 未找到</p>', [], true],
  ['a control where a path can stand', 'en', '<button class="tr-path">重试</button>', [], true],
  ['a path as a control', 'en', '<button class="tr-path">/重试</button>', [], true],
  [
    'a button with a known title and other words',
    'zh',
    SOURCE_ITEM('<button>BAAI fixture Reload</button>'),
    same('button', 'button', 'BAAI fixture Reload'),
    true
  ],
  [
    'a button in an item of a source',
    'zh',
    SOURCE_ITEM('<button>Reload</button>'),
    same('button', 'button', 'Reload'),
    true
  ],
  ['a summary that is not known', 'zh', SOURCE_ITEM('<div>Reload</div>'), [], true],
  ['an item of a source', 'zh', SOURCE_ITEM(''), same('a', 'link', '打开原文 BAAI fixture'), false],
  [
    'words beside the title in its link',
    'zh',
    SOURCE_ITEM(''),
    same('a', 'link', 'Open BAAI fixture'),
    true
  ],
  ['the title at another place', 'zh', '<button aria-label="BAAI fixture">打开</button>', [], true],
  [
    'the title at another place of the tree',
    'zh',
    `${SOURCE_ITEM('')}<b>打开</b>`,
    same('b', 'button', 'BAAI fixture'),
    true
  ],
  [
    'a node that is described by a known text',
    'zh',
    '<ul class="tr-source-items"><h4 id="one">BAAI fixture</h4></ul><button aria-describedby="one">打开</button>',
    [{ of: 'button', role: 'button', name: '打开', description: 'BAAI fixture' }],
    false
  ],
  [
    'the name of a language and the value of its list',
    'en',
    '<select aria-label="Language"><option lang="zh-CN">中文</option></select>',
    [{ of: 'select', role: 'combobox', name: 'Language', value: '中文' }],
    false
  ],
  [
    'words after the name of a language',
    'en',
    '<select><option lang="zh-CN">中文 消息未翻译</option></select>',
    [],
    true
  ],
  [
    'the name of a language without its mark',
    'en',
    '<select><option>中文</option></select>',
    [],
    true
  ],
  [
    'a message that was read aloud in the old language',
    'en',
    '<div class="tr-messages"><p aria-live="polite">已收藏</p></div>',
    [],
    true
  ],
  [
    'the name of a trial at its place',
    'en',
    '<div class="tr-analysis-start"><select><option>模拟模型服务</option></select></div>',
    [],
    false
  ],
  [
    'the name of a trial at another place',
    'en',
    '<button aria-label="模拟模型服务">Something</button>',
    [],
    true
  ],
  [
    'words after it',
    'en',
    '<div class="tr-analysis-start"><select><option>模拟模型服务 不可用</option></select></div>',
    [],
    true
  ],
  ['a title of a trial', 'en', '<b>【模拟】 Example 取消收藏</b>', [], true],
  ['an English button', 'zh', '<button>Delete</button>', [], true],
  ['the old page as a button', 'zh', '<button>Today</button>', [], true],
  ['the old page in its history', 'zh', '<p>这是旧版“Today”功能返回的数量</p>', [], false],
  ['a password', 'zh', '<input type="password" value="secret">', [], false]
]

it.each(CASES)('looks at %s (%s): %s', async (_name, language, html, tree, isFound) => {
  const { look, finish } = scanOf(pageOf(html, tree) as never, language, [
    ...OWN,
    ...TRIAL_OWN[language]
  ])
  await look('a page')
  if (isFound) expect(finish).toThrow()
  else expect(finish).not.toThrow()
})

it('knows the names and sentences of the trial as they are recorded', () => {
  const { intentSummary, rationale } = JSON.parse(TRIAL_PLAN) as Record<string, string>
  expect([TRIAL.summary, TRIAL.rationale]).toEqual([intentSummary, rationale])
  const files = ['wiki', 'services'].map((name) =>
    readFileSync(join(process.cwd(), `src/main/trial/${name}.ts`), 'utf8')
  )
  const source = [TRIAL_PLAN, ...files].join('\n')
  for (const text of Object.values(TRIAL)) expect(source).toContain(text)
})
