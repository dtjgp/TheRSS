/**
 * The checks of the documents that describe the current version: RM5 of
 * docs/audits/2026-12-27-unified-ui/M5_CONTRACT.md. The change log, the decisions and the history may
 * name what is gone, so they are not in the list. What a picture shows, and whether a sentence is
 * true, only a person can check.
 */
import type { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { posix } from 'node:path'

/** Section 17 of the contract. */
export const CURRENT_DOCUMENTS = [
  ...['README.md', 'PRODUCT.md', 'GOALS.md', 'AGENTS.md', 'task_plan.md'],
  ...[
    ...['DESIGN', 'UNIFIED_UI_SPEC', 'ENGINEERING_PRACTICES', 'ROADMAP', 'LOCAL_UPDATE'],
    ...['MARKET_RELEASE', 'AGENT_SETUP', 'PRIVACY', 'SECURITY', 'SUPPORT', 'USER_GUIDE']
  ].map((name) => `docs/${name}.md`),
  ...[
    ...['SKILL.md', 'agents/openai.yaml', 'references/taste-profile.md'],
    ...['references/apple-design.md', 'references/decision-gates.md'],
    'references/project-authority.md'
  ].map((name) => `skills/therss-ui-improvement/${name}`)
]

export type ViewedImages = Record<string, { sha256: string; viewedOn: string }>

/**
 * Somebody looked at each image on this day and saw the unified interface with synthetic data only.
 * After an image changes, look at it again before you write its new digest and date.
 */
export const VIEWED_IMAGES: ViewedImages = {
  'docs/images/therss-discover.png': {
    sha256: '840cc600c4069b2a70db53e2f0233100d5baa36b2a350c903d6739afb9b5d594',
    viewedOn: '2027-01-01'
  },
  'docs/images/therss-library-en.png': {
    sha256: 'd635d29a36fc0fff737e1116f8b022579a3e3f4d2cada22257c44f48d99b44b2',
    viewedOn: '2027-01-01'
  },
  'docs/images/therss-library.png': {
    sha256: '45c20962e7b8664bf99e7d26aba017077c81ab640bd8b9419d9fb5cc0b10b6d3',
    viewedOn: '2027-01-01'
  },
  'docs/images/therss-settings-en.png': {
    sha256: '97327c41ed27dee9d933f888832ddd982ad9c82d06e09c888833ffd47bfdd10b',
    viewedOn: '2027-01-01'
  },
  'docs/images/therss-today-en.png': {
    sha256: '99a547d7c9ff4ede4aa9f27221900d7ae08b45835d5a26e1d8e2c78a2680fd5e',
    viewedOn: '2027-01-01'
  },
  'docs/images/therss-today.png': {
    sha256: 'a42d796ca2fc5a7cfbad64f4431859eb00904fe2465d69161e5c6d0813bf6df2',
    viewedOn: '2027-01-01'
  }
}

export interface DocumentRepository {
  /** All files, relative to the root and with their exact upper and lower case. */
  files: string[]
  read: (file: string) => Buffer
  /** The names of the scripts in `package.json`. */
  commands: string[]
}

const IMAGE_FOLDER = 'docs/images/'
const PICTURE = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|tiff?|heic)$/iu
/** An icon shows nothing of the application, so nobody has to look at it again. Name each one here. */
const ICONS = ['assets/brand/therss-icon-r.svg']
const FENCE = /^[ \t]*(`{3,}|~{3,})[^]*?^[ \t]*\1[`~]*[ \t]*$/gmu
const CODE_SPAN = /(`+)(?!`)[^]*?(?<!`)\1(?!`)/gu
const LINKS = [
  /\]\(\s*<?([^\s<>()]*(?:\([^\s()]*\)[^\s<>()]*)*)>?(?:\s+["'][^"']*["'])?\s*\)/gu,
  /^ {0,3}\[[^\]]+\]:\s*<?([^\s<>]+)/gmu,
  /<\w+\b[^>]*?\b(?:src|href)\s*=\s*"([^"]*)"/giu,
  /<\w+\b[^>]*?\b(?:src|href)\s*=\s*'([^']*)'/giu
]
const HAS_SCHEME = /^(?:[a-z][a-z\d+.-]*:|\/\/)/iu
const COMMAND = /\bnpm run(?:-script)?\s+(?:-\S+\s+)*([\w-]+(?:[:.][\w-]+)*)/gu

/** The anchors that GitHub makes from the headings of a document. */
export function anchorsOf(text: string): string[] {
  const seen = new Map<string, number>()
  return [
    ...text.replace(FENCE, '').matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/gmu)
  ].map(([, heading]) => {
    const anchor = heading!
      .replace(/!?\[([^\]]*)\]\([^)]*\)/gu, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
      .replaceAll(' ', '-')
    const count = seen.get(anchor) ?? 0
    seen.set(anchor, count + 1)
    return count ? `${anchor}-${count}` : anchor
  })
}

interface Link {
  target: string
  /** From the root of the repository. */
  file: string
  anchor: string | undefined
  /** GitHub does not resolve it from the folder of the document. */
  isAbsolute: boolean
}

/** The links and pictures of a document that stay in the repository. */
function linksOf(document: string, text: string): Link[] {
  const plain = text.replace(FENCE, '').replace(CODE_SPAN, '')
  return LINKS.flatMap((form) => [...plain.matchAll(form)].map((match) => match[1]!))
    .filter((target) => !HAS_SCHEME.test(target))
    .map((target) => {
      const [path = '', anchor] = decodeURIComponent(target).split('#')
      const file = path ? posix.join(posix.dirname(document), path) : document
      return { target, file, anchor, isAbsolute: path.startsWith('/') }
    })
}

function linkFindings(links: Link[], repository: DocumentRepository): string[] {
  return links.flatMap(({ target, file, anchor, isAbsolute }) => {
    const exists =
      !isAbsolute &&
      repository.files.some((own) => own === file || own.startsWith(file.replace(/\/?$/u, '/')))
    if (!exists) return [`the link ${target} has no file`]
    if (anchor === undefined) return []
    const headings =
      file.endsWith('.md') && repository.files.includes(file)
        ? anchorsOf(repository.read(file).toString('utf8'))
        : []
    return headings.includes(anchor) ? [] : [`the link ${target} has no heading`]
  })
}

/** The pictures that need a record: all in the folder of the images, and each that a document shows. */
function picturesOf(documents: string[], repository: DocumentRepository): string[] {
  const linked = documents
    .filter((document) => repository.files.includes(document))
    .flatMap((document) => linksOf(document, repository.read(document).toString('utf8')))
    .map(({ file }) => file)
    .filter((file) => PICTURE.test(file) && !ICONS.includes(file))
  return repository.files.filter((file) => file.startsWith(IMAGE_FOLDER) || linked.includes(file))
}

function imageFindings(
  shown: string[],
  images: ViewedImages,
  repository: DocumentRepository
): string[] {
  return [...new Set([...shown, ...Object.keys(images)])].flatMap((file) => {
    const viewed = images[file]
    if (!viewed) return [`${file}: was not viewed`]
    if (!shown.includes(file)) return [`${file}: was viewed, but does not exist`]
    const day = new Date(`${viewed.viewedOn}T00:00:00Z`)
    if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== viewed.viewedOn)
      return [`${file}: has no date when it was viewed`]
    const digest = createHash('sha256').update(repository.read(file)).digest('hex')
    return digest === viewed.sha256 ? [] : [`${file}: changed after it was viewed`]
  })
}

/** Each finding is `file: reason`. An empty list means that all rules hold. */
export function findInDocuments(
  repository: DocumentRepository,
  rules: { documents: string[]; images: ViewedImages; forbidden: string[] }
): string[] {
  const found = rules.documents.flatMap((document) => {
    if (!repository.files.includes(document)) return [`${document}: is missing`]
    const text = repository.read(document).toString('utf8')
    const commands = [...text.matchAll(COMMAND)].map((match) => match[1]!)
    return [
      ...linkFindings(linksOf(document, text), repository),
      ...commands
        .filter((name) => !repository.commands.includes(name))
        .map((name) => `npm run ${name} does not exist`),
      ...rules.forbidden.filter((name) => text.includes(name)).map((name) => `has the name ${name}`)
    ].map((reason) => `${document}: ${reason}`)
  })
  const shown = picturesOf(rules.documents, repository)
  return [...found, ...imageFindings(shown, rules.images, repository)]
}
