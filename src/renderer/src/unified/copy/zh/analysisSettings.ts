import type { ModelProtocol } from '../../../../../shared/models'
import { formatZhFullDate } from '../../../../../shared/readerDisplay'
import { localDateKey } from '../../../../../shared/date'
import type { SaveProviderResult, TestProviderResult } from '../../../../../shared/unifiedSettings'
import { clockTime } from '../clock'

/** The texts of the analysis page of the settings. Step M4-3 owns this file. */

const NOT_IN_TRIAL = '试用中不提供'
const number = (value: number): string => value.toLocaleString('en-US')

export const interestsCopy = {
  name: '研究背景',
  text: '用于生成检索计划。不用于分析论文，也不会改变已有结果。',
  count: (length: number, max: number) => `${number(length)} / ${number(max)} 字符`,
  long: (max: number) => `最多 ${number(max)} 个字符。请缩短后再保存。`,
  characters: '内容中有不能保存的控制字符。请删除后再保存。',
  save: '保存研究背景',
  stored: '现在已保存的研究背景',
  nothingStored: '没有内容',
  loading: '正在读取研究背景',
  unreadable: '现在读不到研究背景。',
  retry: '重新读取'
}

export const defaultRunnerCopy = {
  name: '默认分析方式',
  text: '用于发现和分析，可以在那里为一次操作改选。会调用外部模型，可能产生费用。',
  auto: '自动',
  autoText: '自动：使用上次检索的方式；没有时使用第一个可用的方式。',
  available: (name: string) => `${name}（可用）`,
  unavailable: (name: string) => `${name}（不可用）`,
  checking: '正在检查哪些方式可用',
  unchecked: '现在不能检查哪些方式可用。',
  retry: '重新检查',
  notNow: (name: string) => `${name}现在不可用`
}

type RefusedReason = Extract<SaveProviderResult, { readonly status: 'refused' }>['reason']
type ProviderFieldName = 'name' | 'baseUrl' | 'model' | 'apiKey'
type ConnectionStatus = Extract<TestProviderResult, { readonly testedAt: string }>['status']

const LENGTH_TEXT = '密钥要有 1 至 20,000 个字符。'
const KEY_REQUIRED = '改变接口类型或地址后，请输入新密钥，或先清除已保存的密钥。'

export const providerCopy = {
  name: '模型服务',
  text: '分析和检索计划会发送给这个服务。',
  loading: '正在读取模型服务',
  unreadable: '现在读不到模型服务的设置。',
  retry: '重新读取',
  fields: {
    name: '名称',
    protocol: '接口类型',
    baseUrl: '地址',
    model: '模型',
    apiKey: '密钥'
  } satisfies Readonly<Record<ProviderFieldName | 'protocol', string>>,
  protocols: {
    'openai-compatible': 'OpenAI 兼容',
    'anthropic-compatible': 'Anthropic 兼容'
  } satisfies Readonly<Record<ModelProtocol, string>>,
  addressText: '以 https 开头。本机服务可以用 http。',
  hasKey: '已保存',
  noKey: '未设置',
  keyText: '不填写时保留已保存的密钥。',
  keyRequired: KEY_REQUIRED,
  keyNotSaved: '刚才输入的密钥没有保存，请重新输入。',
  /** The page has already emptied the field. */
  containsKey: '这一项中有密钥，已清空，请重新填写。密钥也要重新输入。',
  invalid: {
    name: '请填写名称，最多 80 个字符。',
    baseUrl: '请检查地址。要以 https 开头（本机服务可以用 http），不能有用户名、密码、问号或井号。',
    model: '请填写模型，最多 200 个字符。',
    apiKey: LENGTH_TEXT
  } satisfies Readonly<Record<ProviderFieldName, string>>,
  addressAgain: '请重新填写地址',
  refused: {
    invalid: '没有保存。请检查有说明的项。',
    'contains-key': '没有保存。请检查有说明的项。',
    'key-required': `没有保存。${KEY_REQUIRED}`,
    'no-encryption': '没有保存。这台 Mac 现在不能加密密钥。',
    trial: NOT_IN_TRIAL
  } satisfies Readonly<Record<RefusedReason, string>>,
  save: '保存',
  needsFields: '名称、地址和模型都要填写。',
  notInTrial: NOT_IN_TRIAL,

  uncertain: '不能确认密钥是否已更换。请重新输入并保存，或继续使用现在的设置。',
  keepCurrent: '继续使用现在的设置',
  stored: '现在已保存的设置',
  nothingStored: '没有已保存的模型服务。',

  test: '测试连接',
  testing: '正在测试连接',
  testText: '会向这个地址发送一次很小的请求，可能产生费用。',
  testOff: {
    trial: NOT_IN_TRIAL,
    nothing: '先保存模型服务，再测试',
    address: '请重新填写地址',
    uncertain: '先处理密钥，再测试',
    changed: '先保存，再测试'
  },
  results: {
    connected: '连接成功',
    authentication_failed: '密钥被拒绝',
    dns_failed: '找不到地址',
    model_not_found: '找不到模型',
    timeout: '超时',
    protocol_error: '回复格式不对',
    network_error: '网络错误'
  } satisfies Readonly<Record<ConnectionStatus, string>>,
  testedAt: (time: string) => {
    const date = new Date(time)
    return `测试时间：${formatZhFullDate(localDateKey(date))} ${clockTime(date)}`
  },
  testFailed: '没有得到测试结果，请重试。',
  noProvider: '没有可以测试的设置。请先保存模型服务。',

  clear: '清除密钥',
  clearQuestion: '清除已保存的密钥？',
  clearText: '清除后不能恢复。需要密钥的服务在重新输入密钥之前不能使用。',
  cancel: '取消',
  clearNow: '清除',
  cleared: '已清除密钥',
  notCleared: '没有清除，请重试。'
}
