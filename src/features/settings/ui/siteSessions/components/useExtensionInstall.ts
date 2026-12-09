import type { NativeMessagingExtensionInfo } from '@shared-core/types'

import { useInstallExtensionMutation } from '@platform/electron/api/useNativeMessagingApi'

import { useClipboard } from '@shared/hooks/useClipboard'

import { useCallback, useState } from 'react'

export interface InstalledExtension {
  path: string
  version: string
  refreshed: boolean
}

/**
 * The install half shared by the status card and the pairing dialog.
 *
 * Chrome only loads an unpacked extension from a folder the user picks, so the
 * app copies the bundled folder to a stable path and puts it on the clipboard.
 * Both surfaces show the same path/version/status block; only their layout
 * differs.
 */
export function useExtensionInstall() {
  const { mutateAsync: installExtension, isPending: isInstalling } = useInstallExtensionMutation()
  const { copy: copyPath, isCopied: isPathCopied } = useClipboard()
  const [installed, setInstalled] = useState<InstalledExtension | null>(null)
  const [hasInstallFailed, setHasInstallFailed] = useState(false)

  const install = useCallback(async () => {
    setHasInstallFailed(false)
    try {
      const result = await installExtension()
      setInstalled({ path: result.path, version: result.version, refreshed: result.refreshed })
      await copyPath(result.path)
    } catch {
      setHasInstallFailed(true)
    }
  }, [copyPath, installExtension])

  return {
    installed,
    installFailed: hasInstallFailed,
    isInstalling,
    isPathCopied,
    copyPath,
    install
  }
}

/**
 * What the installed-folder block says, and which tone it uses.
 *
 * Files being ready is not the same as Chrome loading them, and loading is not
 * the same as pairing. The block only turns green once the extension really
 * paired.
 */
function extensionInstallStatus(
  installed: InstalledExtension | null,
  info: NativeMessagingExtensionInfo | null | undefined
): {
  statusKey: string
  paired: boolean
  loaded: boolean
} | null {
  if (!installed) return null
  const isConnected = info?.status === 'connected'
  const isPaired = isConnected && info?.paired === true
  return {
    statusKey: isPaired
      ? 'ws_extension_install_status_paired'
      : isConnected
        ? 'ws_extension_install_status_unpaired'
        : 'ws_extension_install_status_load',
    paired: isPaired,
    loaded: isConnected || info?.paired === true
  }
}

/**
 * The three install-block fields both surfaces render, with the absent-status
 * fallbacks applied once instead of being spelled out at every call site.
 */
export function extensionInstallView(
  installed: InstalledExtension | null,
  info: NativeMessagingExtensionInfo | null | undefined
) {
  const installStatus = extensionInstallStatus(installed, info)
  return {
    installStatusKey: installStatus?.statusKey ?? null,
    installedPaired: installStatus?.paired ?? false,
    installedLoaded: installStatus?.loaded ?? false
  }
}
