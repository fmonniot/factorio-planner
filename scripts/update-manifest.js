/**
 * update-manifest.js
 *
 * The `latest.json` that the desktop app's updater fetches (see initiatives/desktop-auto-update/plan.md): the version
 * a release carries, and for each platform the update bundle's URL and its minisign signature. Pure: the release's
 * data goes in, the manifest comes out, so the release workflow's `manifest` job and the test share one code path.
 */

/**
 * The platforms with an installer, the key the updater looks its own platform up under, and the update bundle's file
 * name suffix after `factorio-planner_<version>_<platform>`. macOS updates from the tarred `.app`, Linux from the
 * `.AppImage` itself and Windows from the `.msi` itself; the `.dmg` is only for the first install.
 */
export const UPDATE_PLATFORMS = [
  { key: 'darwin-aarch64', platform: 'macos-arm64', suffix: '.app.tar.gz' },
  { key: 'linux-x86_64', platform: 'linux-x86_64', suffix: '.AppImage' },
  { key: 'windows-x86_64', platform: 'windows-x86_64', suffix: '.msi' },
]

/** The update bundle's asset name for one platform, as `release-viewer.yml` uploads it. */
export function updateAssetName(version, { platform, suffix }) {
  return `factorio-planner_${version}_${platform}${suffix}`
}

/**
 * The manifest of one release.
 *
 * @param {object} release
 * @param {string} release.tag        The release's tag, `v0.22.0`; the version is the tag without its leading `v`.
 * @param {string} release.repo       `owner/name`, for the asset URLs.
 * @param {string} release.notes      The release's body.
 * @param {string} release.publishedAt  When the release was published, an RFC 3339 date.
 * @param {Record<string, string>} release.signatures  The `.sig` file's text per asset name. Every platform must have
 *   one: the updater rejects a manifest with an incomplete platform entry, so a partial release has no manifest.
 */
export function buildUpdateManifest({ tag, repo, notes, publishedAt, signatures }) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`"${tag}" is not a release tag (expected vX.Y.Z)`)
  const version = tag.slice(1)
  const published = new Date(publishedAt)
  if (Number.isNaN(published.getTime())) throw new Error(`"${publishedAt}" is not a date`)

  const platforms = {}
  for (const entry of UPDATE_PLATFORMS) {
    const asset = updateAssetName(version, entry)
    const signature = (signatures[asset] ?? '').trim()
    if (!signature) throw new Error(`no signature for ${asset}`)
    // The URL names the tag, never "latest", so an old manifest keeps pointing at its own assets.
    platforms[entry.key] = { signature, url: `https://github.com/${repo}/releases/download/${tag}/${asset}` }
  }

  return {
    version,
    notes: (notes ?? '').trim(),
    // The updater parses RFC 3339; toISOString gives it in UTC with milliseconds, which it accepts, but the
    // seconds-only form is what the plugin's own documentation shows.
    pub_date: published.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    platforms,
  }
}
