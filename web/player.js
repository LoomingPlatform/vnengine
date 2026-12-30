import init, { Player } from './vnengine_web.js'
import { background } from './background.js'

const byId = id => document.getElementById(id)
const stage = byId('stage')
const options = byId('options')
const dialog = byId('dialog')
const screens = byId('screens')
const art = byId('art')
const status = byId('status')
const save = byId('save')
const load = byId('load')
const urls = new Map()
const music = new Audio()
const voice = new Audio()
music.loop = true
let game, config, key, current, song, layout
let backdrop
let persistent = '[{},[]]'

function asset(dir, name, suffixes = ['']) {
    if (!name) return ''
    const path = dir + '/' + name
    if (!urls.has(path)) {
        for (const suffix of suffixes) {
            const bytes = game.asset(path + suffix)
            if (bytes) {
                urls.set(path, URL.createObjectURL(new Blob([bytes])))
                break
            }
        }
        if (!urls.has(path)) {
            urls.set(path, '')
            console.warn('Missing asset', path)
        }
    }
    return urls.get(path)
}

function picture(name) {
    return asset(config.image_dir, name, ['', '.png', '.jpg', '.webp', '.jpeg'])
}

function play(audio, track, dir = config.audio_dir) {
    audio.pause()
    const url = asset(dir, track)
    if (!url) return
    audio.src = url
    audio.play().catch(error => {
        if (error.name !== 'AbortError') status.textContent = error.message
    })
}

function effect(command) {
    if (command.PlaySfx) {
        const sound = new Audio()
        sound.volume = Math.max(0, Math.min(1, command.PlaySfx.volume))
        play(sound, command.PlaySfx.track)
    }
    if (command.PlayVoice) play(voice, command.PlayVoice.track, config.voice_dir)
    if (command === 'StopVoice') voice.pause()
}

function button(parent, text, action) {
    const node = document.createElement('button')
    node.textContent = text
    node.onclick = event => {
        event.stopPropagation()
        action()
    }
    parent.append(node)
    return node
}

const percent = n => n * 100 + '%'
const anchors = {Left:.2, CenterLeft:.35, Center:.5, CenterRight:.65, Right:.8,
    OffscreenLeft:-.25, OffscreenRight:1.25}

function drawSprites() {
    const data = game.sprites()
    if (data === layout) return
    layout = data
    let index = 0
    for (const sprite of JSON.parse(data).sort((a,b) => a.z - b.z)) {
        const [x,y] = sprite.position ?? [anchors[sprite.anchor] ?? .5, 1]
        const [ax,ay] = sprite.anchor_frac ?? [.5,1]
        const layers = sprite.layers.length ? sprite.layers :
            [{image:sprite.image, offset:[0,0], zoom:1, alpha:1}]
        for (const layer of layers) {
            const img = art.children[index++] ?? art.appendChild(new Image())
            const url = picture(layer.image)
            if (url && img.src !== url) img.src = url
            img.hidden = !url
            Object.assign(img.style, {
                height:'100%', left:percent(x + sprite.offset[0] + layer.offset[0]),
                top:percent(y + sprite.offset[1] + layer.offset[1]),
                opacity:sprite.opacity * layer.alpha,
                transformOrigin:percent(ax) + ' ' + percent(ay),
                transform:`translate(${percent(-ax)},${percent(-ay)}) rotate(${sprite.rotation}rad) scale(${sprite.scale[0]*layer.zoom},${sprite.scale[1]*layer.zoom})`
            })
        }
    }
    while (art.children.length > index) art.lastChild.remove()
}

function drawScreen(screen, screenIndex) {
    const called = current.Screen?.inst.name === screen.name
    let clickable = 0
    screen.nodes.forEach((node, index) => {
        const [x,y,w,h] = node.rect
        const [r,g,b,a] = node.color
        const color = `rgba(${255*r},${255*g},${255*b},${a})`
        let el
        if (node.kind === 'Button') {
            // Modal screens consume a button ordinal, HUDs consume a node index.
            const target = called && node.action.length ? clickable++ : index
            el = button(screens, node.text, () => act(called ? 'screen' : 'hud', target, String(screenIndex)))
            el.disabled = !node.action.length || (!!current.Screen && !called)
        } else {
            el = document.createElement(node.kind === 'Image' ? 'img' : 'div')
            if (node.image) el.src = picture(node.image)
            el.textContent = node.text
            el.style.fontSize = node.font_size / config.width * 100 + 'cqw'
            el.style[node.kind === 'Box' ? 'background' : 'color'] = color
            screens.append(el)
        }
        Object.assign(el.style, {left:percent(x), top:percent(y),
            width:w ? percent(w) : 'auto', height:h ? percent(h) : 'auto'})
    })
}

function render(transition) {
    const view = JSON.parse(game.view())
    if (song !== view.music) {
        song = view.music
        play(music, song)
    }
    backdrop.change(picture(view.background), transition)
    drawSprites()
    screens.replaceChildren()
    view.screens.forEach(drawScreen)
    options.replaceChildren()
    dialog.replaceChildren()
    const line = current.Blocking?.Say ?? current.Blocking?.Narrate
    if (line) {
        if (line.speaker) {
            const speaker = document.createElement('strong')
            speaker.textContent = line.speaker
            dialog.append(speaker)
        }
        dialog.append(line.text.replace(/\{\/?(?:b|i|u|color|size)(?:=[^}]*)?\}/g, ''))
    }
    const prompt = current.Menu?.prompt ?? current.Input?.prompt ?? current.Confirm?.message
    if (prompt) options.append(prompt)
    current.Menu?.choices.forEach((text,i) => button(options, text, () => act('menu',i)))
    if (current.Confirm) {
        button(options, 'Yes', () => act('confirm',1))
        button(options, 'No', () => act('confirm',0))
    }
    if (current.Input) {
        const input = document.createElement('input')
        options.append(input)
        const submit = () => act('input',0,input.value)
        input.onkeydown = e => { if (e.key === 'Enter') submit() }
        button(options, 'OK', submit)
        input.focus()
    }
    if (current === 'Finished') button(options, 'Restart', () => start())
    save.disabled = !!current.Blocking?.Pause || current === 'Finished'
}

function dispatch(event) {
    let transition
    for (let steps = 0; event?.Effect; steps++) {
        if (steps >= 4096) throw Error('Too many consecutive effects')
        const scene = event.Effect.Scene
        if (scene?.layer === 'Background') transition = scene.transition
        effect(event.Effect)
        event = JSON.parse(game.act('next',0,''))
    }
    if (event) current = event
    const track = event?.Blocking?.Say?.voice
    if (track) play(voice, track, config.voice_dir)
    render(transition)
    const updated = game.persistent()
    if (updated !== persistent) {
        persistent = updated
        try { localStorage.setItem(key + ':persistent', persistent) }
        catch { status.textContent = 'Persistent storage unavailable' }
    }
}

function act(action = 'next', index = 0, value = '') {
    status.textContent = ''
    if (action !== 'hud') voice.pause()
    dispatch(JSON.parse(game.act(action,index,value)))
}

function start(slot) {
    voice.pause()
    song = undefined
    backdrop.change('', 'Cut')
    game.load(slot?.snapshot, persistent)
    if (slot) dispatch(slot.event)
    else act()
}

function resume() {
    try {
        start(JSON.parse(localStorage.getItem(key)))
        load.disabled = false
        status.textContent = 'Loaded'
    } catch (error) {
        status.textContent = 'Cannot load: ' + error
    }
}

save.onclick = () => {
    try {
        localStorage.setItem(key, JSON.stringify({snapshot:game.save(), event:current}))
        load.disabled = false
        status.textContent = 'Saved'
    } catch (error) { status.textContent = 'Cannot save: ' + error }
}
load.onclick = resume
stage.onclick = () => { if (current?.Blocking) act() }
document.onkeydown = e => {
    if (e.target === document.body && ['Enter',' '].includes(e.key)) {
        e.preventDefault()
        stage.click()
    }
}

let previous
function frame(now) {
    if (current && !document.hidden) {
        const dt = Math.min(.1,(now - (previous ?? now))/1000)
        backdrop.tick(dt)
        const event = game.tick(dt)
        if (event) dispatch(JSON.parse(event))
        drawSprites()
    }
    previous = now
    requestAnimationFrame(frame)
}

async function boot() {
    await init()
    const response = await fetch('game.vnpkg')
    if (!response.ok) throw Error('game.vnpkg HTTP ' + response.status)
    game = new Player(new Uint8Array(await response.arrayBuffer()))
    config = JSON.parse(game.config())
    backdrop = background(byId('background'), config)
    document.title = config.title
    key = 'vnengine:' + location.pathname + ':' + config.title
    const ratio = config.width / config.height
    stage.style.width = `min(100vw, calc((100dvh - 60px) * ${ratio}))`
    stage.style.aspectRatio = ratio
    status.textContent = ''
    try {
        persistent = localStorage.getItem(key + ':persistent') ?? persistent
        if (localStorage.getItem(key)) button(options,'Continue',resume)
    } catch { status.textContent = 'Storage unavailable' }
    button(options,'Start',() => {
        load.disabled = options.children.length < 2
        start()
    })
    requestAnimationFrame(frame)
}
boot().catch(error => { status.textContent = String(error) })
