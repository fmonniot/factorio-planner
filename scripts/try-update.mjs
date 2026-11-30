// The manual run of the desktop app's self-update, against a local server instead of a GitHub release (macOS only).
//
//   node scripts/try-update.mjs build    # a throwaway key, and two debug builds of the app: 0.0.1 (installed) and 0.0.2 (served)
//   node scripts/try-update.mjs install  # put a fresh 0.0.1 in the install folder again, for another try
//   node scripts/try-update.mjs serve    # serve 0.0.2 on 127.0.0.1 and print the command that runs 0.0.1 against it
//
// `serve --tamper` serves the bundle with one byte changed, to see the signature refuse it. `serve --port N` picks the port.
// `--dir D` (any command) picks the work folder; the default is a folder in the system's temp directory.
//
// The apps are named and identified differently from the real one, so the real app and its plans are untouched, and they are
// signed with a key made here, whose public key replaces the real one for these builds only. They are debug builds because
// only a debug build reads FACTORIO_PLANNER_UPDATE_URL (src-tauri/src/update.rs). What it proves and what it does not is in
// the Self-update paragraph of spec/tech-stack.md.
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir, platform, arch } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createUpdateServer, localManifest, localPlatformKey } from './local-update.js'

const OLD_VERSION = '0.0.1'
const NEW_VERSION = '0.0.2'
const PRODUCT = 'Factorio Planner Update Test'
const IDENTIFIER = 'io.github.fmonniot.factorio-planner-update-test'
const KEY_PASSWORD = 'throwaway'
/** The name the bundle is served under; the real file name has spaces in it. */
const BUNDLE_NAME = `update-test_${NEW_VERSION}.app.tar.gz`
const NOTES = [
  '## Highlights',
  '',
  '### A local test update',
  'This update comes from a server on this computer.',
  '- **Signed:** with a key made for this run.',
  '- **Restart:** the app restarts as version ' + NEW_VERSION + '.',
  '',
  '**Full Changelog**: https://example.test',
].join('\n')

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    dir: { type: 'string', default: join(tmpdir(), 'factorio-planner-update-test') },
    port: { type: 'string', default: '8765' },
    tamper: { type: 'boolean', default: false },
  },
})
const [command] = positionals
// The real path: on macOS the app refuses to update (or restart) when any folder above it is a symlink, and the system's temp
// directory is one (/var is /private/var), so the apps must be installed and started by their real path.
mkdirSync(resolve(values.dir), { recursive: true })
const work = realpathSync(resolve(values.dir))
const repo = resolve(import.meta.dirname, '..')
const paths = {
  key: join(work, 'key', 'throwaway.key'),
  old: join(work, 'old'),
  next: join(work, 'new'),
  install: join(work, 'install'),
}
const appName = `${PRODUCT}.app`
const macosBundleDir = join(repo, 'src-tauri', 'target', 'debug', 'bundle', 'macos')

function fail(message) {
  console.error(message)
  process.exit(1)
}

function run(file, args, options = {}) {
  const result = spawnSync(file, args, { stdio: 'inherit', cwd: repo, ...options })
  if (result.status !== 0) fail(`${file} ${args.join(' ')} failed`)
}

/** `ditto` keeps what a copy of an app has to keep (resource forks, signatures, links); a plain copy would not. */
function copyApp(from, to) {
  rmSync(to, { recursive: true, force: true })
  mkdirSync(join(to, '..'), { recursive: true })
  execFileSync('ditto', [from, to])
}

function build() {
  localPlatformKey(platform(), arch())
  mkdirSync(join(work, 'key'), { recursive: true })
  run('npx', ['tauri', 'signer', 'generate', '--ci', '-f', '-p', KEY_PASSWORD, '-w', paths.key])
  const pubkey = readFileSync(`${paths.key}.pub`, 'utf8').trim()
  const privateKey = readFileSync(paths.key, 'utf8').trim()

  const buildVersion = version => {
    const config = join(work, `tauri-${version}.json`)
    writeFileSync(config, JSON.stringify({
      productName: PRODUCT,
      identifier: IDENTIFIER,
      version,
      bundle: { createUpdaterArtifacts: true },
      plugins: { updater: { pubkey } },
    }))
    console.log(`\nBuilding ${PRODUCT} ${version}…`)
    run('npx', ['tauri', 'build', '--debug', '--bundles', 'app', '--config', config], {
      env: {
        ...process.env,
        APPLE_SIGNING_IDENTITY: '-',
        TAURI_SIGNING_PRIVATE_KEY: privateKey,
        TAURI_SIGNING_PRIVATE_KEY_PASSWORD: KEY_PASSWORD,
      },
    })
  }

  buildVersion(OLD_VERSION)
  copyApp(join(macosBundleDir, appName), join(paths.old, appName))
  buildVersion(NEW_VERSION)
  mkdirSync(paths.next, { recursive: true })
  for (const suffix of ['', '.sig']) {
    cpSync(join(macosBundleDir, `${appName}.tar.gz${suffix}`), join(paths.next, `${BUNDLE_NAME}${suffix}`))
  }
  install()
  console.log('\nBuilt. Now run `node scripts/try-update.mjs serve` (with the same --dir, if you gave one).')
}

/** The folder the old app is installed in: one the player (here, you) can write to, and not a disk image or Downloads. */
function install() {
  if (!existsSync(join(paths.old, appName))) fail('There is no built app. Run `build` first.')
  copyApp(join(paths.old, appName), join(paths.install, appName))
  console.log(`Installed ${PRODUCT} ${OLD_VERSION} in ${paths.install}`)
}

function serve() {
  const platformKey = localPlatformKey(platform(), arch())
  const bundlePath = join(paths.next, BUNDLE_NAME)
  if (!existsSync(bundlePath) || !existsSync(`${bundlePath}.sig`)) fail('There is no built update. Run `build` first.')
  const port = Number(values.port)
  const origin = `http://127.0.0.1:${port}`
  const manifest = localManifest({
    version: NEW_VERSION,
    notes: NOTES,
    publishedAt: new Date(),
    platformKey,
    url: `${origin}/${BUNDLE_NAME}`,
    signature: readFileSync(`${bundlePath}.sig`, 'utf8'),
  })
  const server = createUpdateServer({
    manifest,
    bundleName: BUNDLE_NAME,
    bundlePath,
    tamper: values.tamper,
    log: line => console.log(`${new Date().toLocaleTimeString()}  ${line}`),
  })
  server.on('error', error => fail(`The server could not start on port ${port}: ${error.message}`))
  server.listen(port, '127.0.0.1', () => {
    const macos = join(paths.install, appName, 'Contents', 'MacOS')
    const executable = existsSync(macos) ? readdirSync(macos)[0] : undefined
    console.log(`Serving ${NEW_VERSION}${values.tamper ? ' (the bundle is damaged on purpose)' : ''} on ${origin}/latest.json`)
    console.log(`\nIn another terminal, start the old app against it:\n`)
    console.log(`  FACTORIO_PLANNER_UPDATE_URL=${origin}/latest.json "${join(macos, executable ?? '<the app>')}"\n`)
    console.log('Then open the workspace menu, choose Updates and Check for updates…. Expect:')
    console.log(values.tamper
      ? '  the dialog to name a failed install, the app to stay at 0.0.1 and the bundle to be requested once.'
      : `  "Version ${NEW_VERSION} is ready" with the notes, a progress bar after Update and restart, and the app back as ${NEW_VERSION}.`)
    console.log(`  The old app is installed in ${paths.install}.\n`)
    console.log('Ctrl+C stops the server. `install` puts a fresh old app back for another try.\n')
  })
}

const commands = { build, install, serve }
if (!commands[command]) fail('Usage: node scripts/try-update.mjs build | install | serve  [--dir D] [--port N] [--tamper]')
commands[command]()
