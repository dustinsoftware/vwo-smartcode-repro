import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { VWOScript } from 'vwo-smartcode-nextjs'

const args = process.argv.slice(2)
const index = args.indexOf('--version')
const selected = index === -1 ? null : args.splice(index, 2)[1]
const [mode] = args
if ((selected !== null && !['2.2', '3', '3.0'].includes(selected)) || args.length > 1 ||
    (args.length && !['--fast', '--long'].includes(mode))) {
  console.error('Usage: node repro.mjs [--version 2.2|3|3.0] [--fast|--long]')
  process.exit(1)
}
const versions = selected === null ? [2.2, 3] : [Number(selected)]
const trials = mode === '--fast' ? 100 : 1
const duration = mode === '--fast' ? 0 : mode === '--long' ? 32000 : 2600

async function simulate({ control, version }) {
  const frame = () => new Promise(requestAnimationFrame)
  const current = () => document.getElementById('_vis_opt_path_hides')
  const original = current()
  const replacement = document.createElement('style')
  const button = document.querySelector('button')
  const { x, y, width, height } = button.getBoundingClientRect()
  const center = [x + width / 2, y + height / 2]
  const target = () => document.elementFromPoint(...center)
  const opacity = () => getComputedStyle(document.body).opacity
  if (version === 2.2) {
    if (!original?.matches('div._vis_hide_layer') || target() !== original || opacity() !== '1') {
      throw Error('Expected initial SDK DIV over button')
    }
  } else if (original?.tagName !== 'STYLE' || opacity() !== '0' || target() !== button) {
    throw Error('Expected initial SDK STYLE hiding body without blocking button')
  }
  if (!(window._vwo_settings_timer > 0) || window._vwo_code.settings_tolerance() !== 2500) {
    throw Error('Missing SDK settings timer')
  }

  replacement.id = original.id
  document.head.append(replacement)
  original.remove()
  if (control) await frame()
  if (current() !== replacement || replacement.textContent) throw Error('Expected temporary empty STYLE')
  replacement.remove()
  if (current()) throw Error('Expected both nodes removed')
  await frame()

  const visible = node => node.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  const clicks = { button: 0, original: 0 }
  button.onclick = () => clicks.button++
  original.onclick = () => clicks.original++
  window.probe = {
    start: performance.now(), clicks,
    inspect() {
      return {
        version: window._vwo_code.getVersion(),
        isOriginal: current() === original,
        isReplacement: current() === replacement,
        originalConnected: original.isConnected,
        replacementConnected: replacement.isConnected,
        originalVisible: visible(original),
        buttonVisible: visible(button),
        bodyOpacity: opacity(),
        divBackground: original.matches('div') && original.isConnected
          ? getComputedStyle(original).backgroundColor : null,
        hit: target() === original ? 'original' : target() === button ? 'button' : 'other',
        finished: window._vwo_code.finished()
      }
    }
  }
  return center
}

async function run(browser, { version, endpoint, html }, control) {
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' })
  const url = 'https://repro.test/'
  const errors = []
  let pending = 0
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const request = route.request()
    if (request.url() === url) return route.fulfill({ contentType: 'text/html', body: html })
    const { origin, pathname } = new URL(request.url())
    if (origin === 'https://dev.visualwebsiteoptimizer.com' && pathname === endpoint) {
      pending++
      return
    }
    errors.push(`Unexpected ${request.resourceType()}: ${origin}${pathname}`)
    return route.abort()
  })
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  const center = await page.evaluate(simulate, { control, version })
  const blocked = !control && version === 2.2
  const transparent = !control && version === 3

  async function check(count) {
    assert.deepEqual(await page.evaluate(() => probe.inspect()), {
      version,
      isOriginal: !control,
      isReplacement: control,
      originalConnected: !control,
      replacementConnected: control,
      originalVisible: blocked,
      buttonVisible: !transparent,
      bodyOpacity: transparent ? '0' : '1',
      divBackground: blocked ? 'rgb(255, 255, 255)' : null,
      hit: blocked ? 'original' : 'button',
      finished: false
    })
    await page.mouse.click(...center)
    assert.deepEqual(await page.evaluate(() => probe.clicks),
      blocked ? { button: 0, original: count } : { button: count, original: 0 })
    assert.equal(pending, 1, `Expected one pending ${endpoint}`)
    assert.deepEqual(errors, [])
  }

  await check(1)
  if (duration) {
    await page.waitForFunction(ms => performance.now() - probe.start >= ms, duration,
      { timeout: duration + 5000 })
    await check(2)
  }
  await page.close()
}

async function runVersion(browser, version) {
  const accountId = '123456'
  const endpoint = version === 2.2 ? '/j.php' : `/tag/${accountId}.js`
  const element = VWOScript({ accountId, version, type: 'ASYNC', settingsTimeout: 2500 })
  const script = element.props.children.find(child => child.type === 'script')
  const html = `<!doctype html><head>
  <script id="${script.props.id}">${script.props.dangerouslySetInnerHTML.__html}</script>
  <script>clearTimeout(window._vwo_settings_timer)</script>
</head><body><button>Probe</button></body>`
  const sdk = { version, endpoint, html }

  console.log(`Chromium ${browser.version()}, SmartCode ${version.toFixed(1)} ASYNC, pending ${endpoint}`)
  console.log(`${trials} pair(s), recheck: ${duration} ms`)
  for (let i = 0; i < trials; i++) {
    await Promise.all([run(browser, sdk, false), run(browser, sdk, true)])
  }
  const pass = `PASS ${trials}/${trials}`
  console.log(`${pass} same turn: ` + (version === 2.2
    ? 'original white DIV restored, body opacity=1, hit=DIV, clicks=DIV'
    : 'original STYLE restored, body opacity=0, hit=BUTTON, clicks=BUTTON'))
  console.log(`${pass} one frame: empty replacement STYLE restored, body opacity=1, hit=BUTTON, clicks=BUTTON`)
}

const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND'] })
try {
  for (const version of versions) await runVersion(browser, version)
} finally {
  await browser.close()
}
