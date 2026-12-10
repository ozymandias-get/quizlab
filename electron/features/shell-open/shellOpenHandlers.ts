import { failure, success } from '../../../shared/lib/typedIpc.js'
import { APP_CONFIG } from '../../app/constants.js'
import { hasTrustedIpcSender } from '../../core/ipcSecurity.js'
import { registerIpcHandler } from '../../core/typedIpcMain.js'
import {
  getShellIntegrationStatus,
  getShellMenuLabel,
  installShellIntegration,
  removeShellIntegration
} from './shellIntegrationManager.js'

let isHandlersRegistered = false

export function registerShellOpenHandlers(): void {
  if (isHandlersRegistered) return
  isHandlersRegistered = true

  const { IPC_CHANNELS } = APP_CONFIG

  registerIpcHandler(
    IPC_CHANNELS.SHELL_INTEGRATION_STATUS,
    async () => {
      return success(await getShellIntegrationStatus())
    },
    hasTrustedIpcSender,
    failure('unauthorized', 'Not authorized')
  )

  registerIpcHandler(
    IPC_CHANNELS.SHELL_INTEGRATION_INSTALL,
    async (_event, locale?: string) => {
      const label = getShellMenuLabel(typeof locale === 'string' ? locale : undefined)
      return success(await installShellIntegration(label))
    },
    hasTrustedIpcSender,
    failure('unauthorized', 'Not authorized')
  )

  registerIpcHandler(
    IPC_CHANNELS.SHELL_INTEGRATION_REMOVE,
    async () => {
      return success(await removeShellIntegration())
    },
    hasTrustedIpcSender,
    failure('unauthorized', 'Not authorized')
  )
}
