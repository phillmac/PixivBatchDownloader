const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const { diagnosticsLoader } = require('./helpers/diagnostics-harness.cjs')

/** 执行实际抓取方法，避免复制其所有权和错误处理分支。 */
const source = ts.createSourceFile(
  'base.ts',
  fs.readFileSync('src/ts/crawl/InitPageBase.ts', 'utf8'),
  ts.ScriptTarget.Latest,
  true
)
const base = source.statements.find(
  (node) => ts.isClassDeclaration(node) && node.name.text === 'InitPageBase'
)
const method = base.members.find(
  (node) => node.name?.getText(source) === 'getWorksData'
)
const code = ts.transpileModule(`class Page { ${method.getText(source)} }`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText
const { DownloadThrottledError } = diagnosticsLoader(vm.createContext({}), {
  'webextension-polyfill': {},
  '../EVT': {},
  '../utils/Utils': {},
})('download/GlobalDownloadLease.ts')

for (const stale of [false, true]) {
  test(`explicit series throttle stops without a generic metadata retry; stale=${stale}`, async () => {
    const generation = {},
      states = { stopCrawl: false }
    let current = true,
      merges = 0,
      stops = 0,
      finalized = 0,
      advanced = 0,
      sleeps = 0
    const Page = vm.runInNewContext(`${code}\nPage`, {
      DownloadThrottledError,
      ownsCrawl: (g) => g === generation && current,
      states,
      filter: { check: async () => true },
      Tools: { getWorkTypeVague: () => 'novels' },
      pageType: { type: 0, list: {} },
      EVT: {
        fire: (event) => {
          assert.equal(event, 'stopCrawl')
          stops++
        },
      },
      Utils: {
        sleep: async () => {
          sleeps++
          throw new Error('unexpected generic retry')
        },
      },
      MergeNovel: class {
        async merge() {
          merges++
          if (stale) current = false
          throw new DownloadThrottledError(60000)
        }
      },
    })
    const page = new Page()
    page.mergedNovelCount = 0
    page.metadataPermit = () => ({})
    page.crawlFinished = () => finalized++
    page.afterGetWorksData = () => advanced++
    await page.getWorksData({ id: 'fixture', type: 'novelSeries' }, generation)
    assert.equal(merges, 1)
    assert.equal(stops, stale ? 0 : 1)
    assert.equal(finalized, stale ? 0 : 1)
    assert.equal(states.stopCrawl, !stale)
    assert.equal(advanced, 0)
    assert.equal(sleeps, 0)
    assert.equal(page.mergedNovelCount, 0)
  })
}
