/**
 * tauri-versions.js
 *
 * `tauri build` refuses to run when the npm packages (@tauri-apps/api, @tauri-apps/cli) and the `tauri` crate differ in
 * major or minor version. Dependabot updates the two ecosystems in separate pull requests, and the crate can lag behind
 * (a new `tauri` may need a newer Rust than src-tauri/Cargo.toml's rust-version, so Cargo keeps the old one), so the
 * mismatch only showed when a release built the installers. This is the same comparison, over the two lockfiles, so the
 * unit tests (scripts/__tests__/tauri-versions.test.js, which reads the real lockfiles) fail the pull request instead.
 * Pure: the lockfiles' text goes in, the problems come out.
 */

/** The npm packages that must track the crate's major.minor. */
export const NPM_PACKAGES = ['@tauri-apps/api', '@tauri-apps/cli']

/** `2.13.0` → `2.13`; undefined for anything that is not a version. */
export function majorMinor(version) {
  const match = /^(\d+)\.(\d+)\./.exec(version ?? '')
  return match ? `${match[1]}.${match[2]}` : undefined
}

/** The `tauri` crate's locked version in a Cargo.lock's text, or undefined. */
export function crateVersion(cargoLock) {
  const match = /\[\[package\]\]\nname = "tauri"\nversion = "([^"]+)"/.exec(cargoLock)
  return match?.[1]
}

/** An npm package's locked version in a parsed package-lock.json, or undefined. */
export function npmVersion(packageLock, name) {
  return packageLock.packages?.[`node_modules/${name}`]?.version
}

/**
 * The reasons the versions do not line up (empty when they do).
 *
 * @param {string} cargoLock    The text of src-tauri/Cargo.lock.
 * @param {object} packageLock  The parsed package-lock.json.
 * @returns {string[]}
 */
export function tauriVersionProblems(cargoLock, packageLock) {
  const crate = crateVersion(cargoLock)
  if (!crate) return ['src-tauri/Cargo.lock has no `tauri` package']
  const problems = []
  for (const name of NPM_PACKAGES) {
    const npm = npmVersion(packageLock, name)
    if (!npm) {
      problems.push(`package-lock.json has no ${name}`)
    } else if (majorMinor(npm) !== majorMinor(crate)) {
      problems.push(
        `${name} ${npm} and the tauri crate ${crate} differ in major or minor version; ` +
          `\`tauri build\` refuses that. Update the lagging side (a crate that needs a newer Rust than ` +
          `src-tauri/Cargo.toml's rust-version stays behind: raise it, with MSRV in desktop.yml).`,
      )
    }
  }
  return problems
}
