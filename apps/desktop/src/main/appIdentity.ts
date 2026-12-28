/// The Windows identity of a WeftCut process: the AppUserModelID (taskbar icon,
/// window grouping, notification settings) and the toast activator CLSID (the
/// COM class Windows calls when a notification is clicked). See ADR 0163.
export interface WindowsAppIdentity {
  appUserModelId: string
  toastActivatorClsid: string
}

/// The installed app's identity. Both values are STABLE across releases:
/// changing the AUMID orphans pinned shortcuts and the user's notification
/// settings; changing the CLSID strands notifications already in the
/// notification center.
///
/// `appUserModelId` MUST equal `appId` in electron-builder.yml: the NSIS
/// installer stamps `appId` onto the Start Menu and Desktop shortcuts, and
/// Windows links a window to its shortcut only when the two match (otherwise a
/// blank taskbar icon). appIdentity.test.ts pins them.
export const PACKAGED_WINDOWS_IDENTITY: WindowsAppIdentity = {
  appUserModelId: 'dev.travelstudio.desktop',
  toastActivatorClsid: '{6C0E2B0B-5D0D-4B1E-9B57-2E0C5B6F41D7}',
}

/// An unpackaged run's identity. It differs from the installed app's in both
/// fields: Electron gives an unpackaged run its own Start Menu shortcut to a
/// bare electron.exe, and two shortcuts claiming one AUMID let Windows route
/// the installed app's notification clicks through the dev one.
export const DEV_WINDOWS_IDENTITY: WindowsAppIdentity = {
  appUserModelId: 'dev.travelstudio.desktop.dev',
  toastActivatorClsid: '{A83B7C15-12F4-4C6A-8E39-7F5D90C1E2B4}',
}

export function windowsAppIdentity(packaged: boolean): WindowsAppIdentity {
  return packaged ? PACKAGED_WINDOWS_IDENTITY : DEV_WINDOWS_IDENTITY
}
