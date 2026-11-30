// Prints the desktop updater's latest.json for a release (see scripts/update-manifest.js). Run by the `manifest` job
// of release-viewer.yml after the desktop installers and their signatures are attached:
//
//   gh release view "$TAG" --json body,publishedAt > release.json
//   gh release download "$TAG" --pattern '*.sig' --dir sigs
//   node scripts/build-update-manifest.mjs --tag "$TAG" --repo "$GITHUB_REPOSITORY" --release release.json --sigs sigs > latest.json
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { buildUpdateManifest } from './update-manifest.js'

const { values } = parseArgs({
  options: {
    tag: { type: 'string' },
    repo: { type: 'string' },
    release: { type: 'string' },
    sigs: { type: 'string' },
  },
})
for (const name of ['tag', 'repo', 'release', 'sigs']) {
  if (!values[name]) {
    console.error(`missing --${name}`)
    process.exit(2)
  }
}

const release = JSON.parse(readFileSync(values.release, 'utf8'))
const signatures = {}
for (const file of readdirSync(values.sigs).filter(f => f.endsWith('.sig'))) {
  signatures[file.slice(0, -'.sig'.length)] = readFileSync(join(values.sigs, file), 'utf8')
}

try {
  const manifest = buildUpdateManifest({
    tag: values.tag,
    repo: values.repo,
    notes: release.body,
    publishedAt: release.publishedAt,
    signatures,
  })
  process.stdout.write(JSON.stringify(manifest, null, 2) + '\n')
} catch (error) {
  console.error(error.message)
  process.exit(1)
}
