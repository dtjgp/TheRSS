import './analysis.css'
import { DefaultRunnerSetting } from './DefaultRunnerSetting'
import { InterestsSetting } from './InterestsSetting'
import { ProviderSetting } from './ProviderSetting'

export function AnalysisSettings() {
  return (
    <>
      <InterestsSetting />
      <DefaultRunnerSetting />
      <ProviderSetting />
    </>
  )
}
