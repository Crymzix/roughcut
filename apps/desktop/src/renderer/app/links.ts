/// The project's public web presence. The repo (package.json `homepage`) is
/// the single root; releases / issues hang off it. Used by the Help menu and
/// the About dialog.
export const REPO_URL = "https://github.com/Crymzix/roughcut";
/// The author of WeftCut, credited in the About dialog.
export const AUTHOR_URL = "https://github.com/UncleChair";
export const RELEASES_URL = `${REPO_URL}/releases`;
export const ISSUES_URL = `${REPO_URL}/issues`;
/// `HEAD` follows the default branch of the repo.
export const LICENSE_URL = `${REPO_URL}/blob/HEAD/LICENSE`;
export const THIRD_PARTY_NOTICES_URL = `${REPO_URL}/blob/HEAD/THIRD-PARTY-NOTICES.md`;
export const releaseNotesUrl = (version: string) => `${REPO_URL}/blob/HEAD/docs/release-notes/${version}.md`;

/// Open an external URL in the default browser via the audited `shell:open`
/// IPC (main refuses non-http(s) targets). Fire-and-forget: menu handlers
/// can't await, and a failed open must not wedge the menu.
export function openExternal(url: string): void {
  void window.api.shell.open(url).catch((error: unknown) => {
    console.error("[weftcut/links] failed to open external URL:", error);
  });
}
