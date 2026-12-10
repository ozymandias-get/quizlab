import type { AutomationConfig } from '@shared-core/types'

import { useElectronMutation } from '../useElectron'

export function useGenerateFocusScript() {
  return useElectronMutation<string | null, { config: AutomationConfig; composerToken?: string }>(
    (api, { config, composerToken }) => api.automation.generateFocusScript(config, composerToken),
    { showErrorToast: false }
  )
}

export function useGenerateClickSendScript() {
  return useElectronMutation<string | null, { config: AutomationConfig; composerNodeId?: string }>(
    (api, { config, composerNodeId }) =>
      composerNodeId === undefined
        ? api.automation.generateClickSendScript(config)
        : api.automation.generateClickSendScript(config, composerNodeId),
    { showErrorToast: false }
  )
}

export function useGenerateAutoSendScript() {
  return useElectronMutation<
    string | null,
    {
      config: AutomationConfig
      text: string
      submit: boolean
      append?: boolean
    }
  >(
    (api, { config, text, submit: isSubmit, append: shouldAppend }) =>
      api.automation.generateAutoSendScript(config, text, isSubmit, shouldAppend === true),
    { showErrorToast: false }
  )
}

export function useGenerateValidateSelectorsScript() {
  return useElectronMutation<string | null, AutomationConfig>(
    (api, config) => api.automation.generateValidateSelectorsScript(config),
    { showErrorToast: false }
  )
}

export function useGenerateWaitForSubmitReadyScript() {
  return useElectronMutation<
    string | null,
    {
      config: AutomationConfig
      options?: { timeoutMs?: number; settleMs?: number; minimumWaitMs?: number }
    }
  >(
    (api, { config, options }) => api.automation.generateWaitForSubmitReadyScript(config, options),
    { showErrorToast: false }
  )
}
