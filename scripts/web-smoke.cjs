// Run after scripts/build-web.ps1 from the workspace root with playwright-core installed.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const { chromium } = require('playwright-core')

async function smoke(browser) {
    const project = fs.mkdtempSync('build/web-smoke-')
    fs.mkdirSync(project + '/script')
    fs.copyFileSync('demo/project.toml', project + '/project.toml')
    fs.cpSync('demo/plugins', project + '/plugins', {recursive:true})
    fs.writeFileSync(project + '/script/main.vn', `
define e = Character("Eileen")
default waved = False
screen hud:
    button "Wave" x=0.1 y=0.1 w=0.2 h=0.1:
        set waved = True
screen modal:
    button "Accept" x=0.4 y=0.4 w=0.2 h=0.1:
        return "yes"
label start:
    plugin journal "smoke"
    pause 1.5
    with fadewhite 1.0
    e "Ready" with dissolve 1.0
    show screen hud
    call screen modal
    if waved:
        menu "Pick" with fade 1.0:
            "Next":
                "Done"
    else:
        "HUD failed"
`)
    const pkg = project + '/smoke.vnpkg'
    execFileSync('cargo', ['run','--locked','-p','vnengine-pack','--','--project',project,'--output',pkg])
    const page = await browser.newPage({ reducedMotion:'no-preference', hasTouch:true })
    const errors = []
    page.on('pageerror', error => errors.push(error))
    page.setDefaultTimeout(5000)
    await page.route('http://localhost/**', route => {
        const name = new URL(route.request().url()).pathname.slice(1) || 'index.html'
        if (!/^[\w.-]+$/.test(name)) return route.abort()
        const path = name === 'game.vnpkg' ? pkg : 'build/player/' + name
        return route.fulfill({path})
    })
    // Advance only the game's animation clock. Wall-clock delays on CI must
    // not let a timed pause finish between the simulated user inputs.
    await page.addInitScript(() => {
        let callback
        let now = 0
        window.requestAnimationFrame = fn => { callback = fn }
        window.framesForTest = count => {
            for (let i=0; i<count; i++) callback(now += 50)
        }
    })
    await page.goto('http://localhost/')
    const frames = count => page.evaluate(n => window.framesForTest(n), count)
    const click = text => page.getByText(text, {exact:true}).evaluate(button => button.click())
    const dialog = page.locator('#dialog')
    const opacity = () => page.locator('#world').evaluate(el => Number(getComputedStyle(el).opacity))
    await click('Start')
    await frames(2)
    await page.mouse.click(200, 200)
    await page.touchscreen.tap(200, 200)
    await page.keyboard.press('Enter')
    await page.keyboard.press('Space')
    await frames(20)
    assert.equal(await dialog.textContent(), '')
    assert.equal(await opacity(), 1)
    await frames(19)
    assert.ok(await opacity() < .2)
    assert.equal(await page.locator('#stage').evaluate(el => el.style.backgroundColor), 'rgb(255, 255, 255)')
    await frames(20)
    assert.ok(Math.abs(await opacity() - .5) < .1)
    assert.equal(await dialog.textContent(), '')
    await frames(17)
    assert.match(await dialog.innerText(), /Ready/)
    await page.keyboard.press('Enter')
    await click('Wave')
    await click('Accept')
    await frames(10)
    assert.equal(await page.locator('#options').textContent(), '')
    assert.ok(await opacity() < .2)
    await frames(12)
    await click('Next')
    await click('Save')
    const kv = await page.evaluate(() => {
        const slot = Object.values(localStorage).map(raw => JSON.parse(raw)).find(value => value.snapshot)
        return JSON.parse(slot.snapshot).plugin_kv
    })
    assert.deepEqual(JSON.parse(kv['journal.last_cmd']), ['smoke'])
    assert.equal(kv['journal.choices'], '1')
    await page.reload()
    await click('Start')
    await frames(41)
    assert.ok(await opacity() < .2)
    await click('Load')
    await frames(50)
    assert.equal(await dialog.innerText(), 'Done')
    assert.equal(await opacity(), 1)

    await page.emulateMedia({reducedMotion:'reduce'})
    await page.reload()
    await click('Start')
    await frames(33)
    assert.match(await dialog.innerText(), /Ready/)
    assert.deepEqual(errors, [])
}

async function main() {
    const browser = await chromium.launch({channel:process.env.WEB_TEST_CHANNEL})
    try {
        await smoke(browser)
    } finally {
        await browser.close()
    }
}

main().catch(error => {
    console.error(error)
    process.exitCode = 1
})
