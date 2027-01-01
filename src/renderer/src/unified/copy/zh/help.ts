import type { UiEnvironment } from '../../../../../shared/unifiedSettings'
import { PAGE_NAMES } from './common'

/** The help is a part of the application. It has no links, so it opens no page. */
export const helpCopy = {
  title: 'TheRSS 帮助',

  shortcuts: '快捷键',
  /** The names and the keys are those of the menu; a test compares them. */
  keys: [
    ['⌘,', '设置…'],
    ['⌘W', '关闭窗口'],
    ['⌘Z', '撤销'],
    ['⌘F', '查找'],
    ['⌘1', PAGE_NAMES.today],
    ['⌘2', PAGE_NAMES.weekly],
    ['⌘3', PAGE_NAMES.discover],
    ['⌘4', PAGE_NAMES.library],
    ['⌘5', PAGE_NAMES.statistics],
    ['⌘0', '实际大小'],
    ['⌘+', '放大'],
    ['⌘-', '缩小'],
    ['⇧⌘D', '收藏或取消收藏'],
    ['⌘⌫', '不感兴趣'],
    ['⇧⌘A', '分析']
  ],
  shortcutsNote:
    '在文字框中，⌘Z 只撤销文字。“收藏或取消收藏”“不感兴趣”和“分析”用于打开的论文或选中的一行；“分析”只打开分析页，不会开始分析。',

  pages: '五个页面',
  pageTexts: [
    [PAGE_NAMES.today, '阅读每天的日报，收藏论文，写摘记。'],
    [PAGE_NAMES.weekly, '阅读每周的汇总，打开其中的论文。'],
    [PAGE_NAMES.discover, '按你的问题检索选中的信息源。检索计划和每个信息源的结果都可以查看。'],
    [PAGE_NAMES.library, '查看收藏的内容，用项目整理，找到以前的摘记。'],
    [PAGE_NAMES.statistics, '查看检索、返回记录和分析的数量。']
  ],
  /** What the setting of the language cannot change. */
  systemLanguage:
    '有些文字跟随这台 Mac 的系统语言，不随“外观”中的语言改变：系统打开面板的按钮、“编辑”菜单中由系统加入的项目、“关于”窗口的正文，以及旁白说出的控件类型。',

  analysis: '摘要分析的限制',
  analysisTexts: [
    '分析论文时只使用摘要和论文信息，不读取全文。分析代码库时只使用简介。',
    '结果由模型生成，可能有错误，不能当作已经核实的论文结论。引用之前请阅读原文。',
    '使用模型服务可能产生费用。只有按下分析按钮才会开始。'
  ],

  data: '数据保存在哪里',
  dataPlaces: {
    normal: '资料库、摘记、分析和设置保存在这台电脑的 ~/Library/Application Support/therss。',
    'test-package':
      '这是测试包。它的数据保存在这台电脑的 ~/Library/Application Support/therss-unified-test，与正式应用分开。',
    trial: '这是试用。它的数据保存在一个临时文件夹中，与正式应用分开。'
  } satisfies Readonly<Record<UiEnvironment['mode'], string>>,
  dataUnknown: '资料库、摘记、分析和设置保存在这台电脑的应用数据文件夹中。',
  dataTexts: [
    '日报和周报留在你选择的文件夹中，TheRSS 只读取它们。',
    '模型服务的密钥由系统加密后保存。页面、导出的内容和 MCP 都没有密钥。'
  ],

  network: '哪些操作联网',
  networkTexts: [
    '检索：问题和已启用的研究背景交给所选的模型服务、Codex 或 Claude Code，检索词发送到选中的信息源。',
    '分析：摘要和论文信息发送到所选的模型服务、Codex 或 Claude Code。',
    '测试模型服务的连接。',
    '刷新一个信息源的内容。',
    '从 arXiv 取得一篇论文的信息。',
    '写入知识库之前的预览：下载 arXiv 的 PDF，可能用 Codex 分析其中的文字。',
    '打开原文：在浏览器中打开网站。'
  ],
  networkNote: '阅读日报和周报、查找、收藏、摘记、项目和统计不联网。',

  mcp: 'MCP 的设置方法',
  mcpText:
    '其他本机工具可以通过 MCP 只读查询 TheRSS 的数据，不能修改数据，也读不到密钥。默认读取正式应用的数据库。',
  mcpSteps: [
    { text: '打开一次正式应用，然后在 TheRSS 的源代码文件夹中运行：', code: 'npm run build:mcp' },
    {
      text: '在 Codex 中使用时运行：',
      code: 'codex mcp add therss -- node <源代码文件夹>/out/mcp/stdio.js'
    },
    {
      text: '在 Claude Code 中使用时运行：',
      code: 'claude mcp add --transport stdio --scope user therss -- node <源代码文件夹>/out/mcp/stdio.js'
    }
  ],
  mcpToolsText: '一共有三个工具：',
  mcpTools: [
    ['list_today_items', '列出旧版 Today 的数据，不是新的日报。'],
    ['get_item', '读取一条记录。'],
    ['get_analysis_context', '读取一条记录用于分析的内容。']
  ]
} as const
