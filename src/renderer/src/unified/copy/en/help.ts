import type { Words } from '../language'
import type * as zh from '../zh/help'
import { PAGE_NAMES } from './common'

/** The help is a part of the application. It has no links, so it opens no page. */
export const helpCopy = {
  title: 'TheRSS help',

  shortcuts: 'Keyboard shortcuts',
  /** The names and the keys are those of the menu; a test compares them. */
  keys: [
    ['⌘,', 'Settings…'],
    ['⌘W', 'Close window'],
    ['⌘Z', 'Undo'],
    ['⌘F', 'Find'],
    ['⌘1', PAGE_NAMES.today],
    ['⌘2', PAGE_NAMES.weekly],
    ['⌘3', PAGE_NAMES.discover],
    ['⌘4', PAGE_NAMES.library],
    ['⌘5', PAGE_NAMES.statistics],
    ['⌘0', 'Actual size'],
    ['⌘+', 'Zoom in'],
    ['⌘-', 'Zoom out'],
    ['⇧⌘D', 'Save or remove from saved'],
    ['⌘⌫', 'Not interested'],
    ['⇧⌘A', 'Analyze']
  ],
  shortcutsNote:
    'In a text field, ⌘Z only undoes text. “Save or remove from saved”, “Not interested” and “Analyze” act on the open paper or the selected row. “Analyze” only opens the analysis page and does not start an analysis.',

  pages: 'The five pages',
  pageTexts: [
    [PAGE_NAMES.today, 'Read the daily report, save papers and write notes.'],
    [PAGE_NAMES.weekly, 'Read the summary of each week and open its papers.'],
    [
      PAGE_NAMES.discover,
      'Search the selected sources with your question. You can see the search plan and the result of each source.'
    ],
    [PAGE_NAMES.library, 'See what you saved, sort it into projects and find earlier notes.'],
    [PAGE_NAMES.statistics, 'See how many searches, results and analyses there are.']
  ],
  systemLanguage:
    'Some texts follow the system language of this Mac, not the language in “Appearance”: the buttons in system file dialogs, the items that macOS adds to the “Edit” menu, the text of the “About” window, and the control types that VoiceOver reads.',

  analysis: 'Limits of the abstract analysis',
  analysisTexts: [
    'The analysis of a paper uses only its abstract and details, not the full text. The analysis of a repository uses only its description.',
    'A model writes the results. They can be wrong and are not verified findings of the paper. Read the original before you cite it.',
    'A model service may cost money. An analysis starts only when you press its button.'
  ],

  data: 'Where your data is',
  dataPlaces: {
    normal:
      'The library, notes, analyses and settings are on this Mac in ~/Library/Application Support/therss.',
    'test-package':
      'This is the test package. Its data is on this Mac in ~/Library/Application Support/therss-unified-test, apart from the regular application.',
    trial:
      'This is the trial. Its data is in a temporary folder, apart from the regular application.'
  },
  dataUnknown:
    'The library, notes, analyses and settings are in the application data folder on this Mac.',
  dataTexts: [
    'Daily and weekly reports stay in the folder you chose. TheRSS only reads them.',
    'The system encrypts the key of the model service before it is saved. No page, export or MCP answer contains it.'
  ],

  network: 'What uses the network',
  networkTexts: [
    'Searches: your question and the research background, if it is on, go to the chosen model service, Codex or Claude Code. The search terms go to the selected sources.',
    'Analyses: the abstract and the details of the paper go to the chosen model service, Codex or Claude Code.',
    'Testing the connection to the model service.',
    'Refreshing the content of one source.',
    'Getting the details of a paper from arXiv.',
    'The preview before a write to the knowledge base: it downloads the PDF from arXiv and may analyze its text with Codex.',
    'Opening an original: the website opens in your browser.'
  ],
  networkNote:
    'Reading daily and weekly reports, finding, saving, notes, projects and statistics do not use the network.',

  mcp: 'How to set up MCP',
  mcpText:
    'Other tools on this Mac can read the data of TheRSS through MCP. They can’t change data or read the key. By default, they read the database of the regular application.',
  mcpSteps: [
    {
      text: 'Open the regular application once, then run this in the source code folder of TheRSS:',
      code: 'npm run build:mcp'
    },
    {
      text: 'To use it in Codex, run:',
      code: 'codex mcp add therss -- node <source code folder>/out/mcp/stdio.js'
    },
    {
      text: 'To use it in Claude Code, run:',
      code: 'claude mcp add --transport stdio --scope user therss -- node <source code folder>/out/mcp/stdio.js'
    }
  ],
  mcpToolsText: 'There are three tools:',
  mcpTools: [
    ['list_today_items', 'Lists data of the old Today feature, not the new daily report.'],
    ['get_item', 'Reads one record.'],
    ['get_analysis_context', 'Reads what an analysis of one record uses.']
  ]
} satisfies Words<typeof zh.helpCopy>
