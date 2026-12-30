import init, { Player } from './vnengine_web.js'
import { background, directions, reveal } from './background.js'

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

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const maskedImages = new WeakMap()

function spriteEffect(animation, exiting) {
    const fx = { x:0, y:0, alpha:1, zoom:1 }
    if (reducedMotion.matches) {
        if (exiting) fx.alpha = 0
        return fx
    }
    // A cut can still carry an ATL on-hide track. Its own opacity applies.
    if (!animation?.duration) return fx
    const progress = Math.min(1, animation.elapsed / animation.duration)
    const visible = exiting ? 1-progress : progress
    const [kind, params] = Object.entries(animation.transition)[0]
    if (kind === 'Slide' || kind === 'Push') {
        const [dx,dy] = directions[params.direction]
        fx.x = dx*(1-visible)
        fx.y = dy*(1-visible)
    } else if (['Blinds','Iris','Squares','Pixelate'].includes(kind)) {
        fx.mask = { kind, params, visible }
    } else {
        fx.alpha = visible
        if (kind === 'Zoom') fx.zoom = .5 + .5*visible
    }
    return fx
}

function spriteLayer(parent, index, url, mask) {
    let node = parent.children[index]
    const tag = mask ? 'canvas' : 'img'
    if (node?.localName !== tag) {
        const replacement = document.createElement(tag)
        if (node) node.replaceWith(replacement)
        else parent.append(replacement)
        node = replacement
    }
    if (!mask) {
        if (url && node.src !== url) node.src = url
        return node
    }

    let image = maskedImages.get(node)
    if (!image || image.src !== url) {
        image = new Image()
        maskedImages.set(node, image)
        image.src = url
    }
    node.hidden = !image.naturalWidth
    if (node.hidden) return node
    const {kind, params, visible} = mask
    const pixelated = kind === 'Pixelate'
    const block = pixelated ? 1 + Math.round(47*(1-visible)) : 1
    const width = Math.ceil(image.naturalWidth/block)
    const height = Math.ceil(image.naturalHeight/block)
    if (node.width !== width) node.width = width
    if (node.height !== height) node.height = height
    node.style.aspectRatio = image.naturalWidth + '/' + image.naturalHeight
    node.style.imageRendering = pixelated ? 'pixelated' : 'auto'
    const ctx = node.getContext('2d')
    ctx.clearRect(0,0,width,height)
    ctx.save()
    if (!pixelated) reveal(ctx, kind, params, visible, width, height)
    ctx.drawImage(image, 0, 0, width, height)
    ctx.restore()
    return node
}

const planes = new Map()
let lastCamera

function createPlanes() {
    for (const [name, id, depth] of JSON.parse(game.planes())) {
        const element = document.createElement('div')
        element.dataset.layer = name
        art.append(element)
        planes.set(name, {element, id, depth})
    }
}

function movePlane(element, depth, camera) {
    const zoom = 1 + (camera.zoom - 1)*depth
    // Scale around the stage centre after panning in normalized coordinates.
    element.style.transform = `scale(${zoom}) translate(${percent(-camera.x*depth)},${percent(-camera.y*depth)})`
}

function drawCamera() {
    const data = game.camera(reducedMotion.matches)
    if (data === lastCamera) return
    lastCamera = data
    const camera = JSON.parse(data)
    // The main backdrop uses BG_PARALLAX in the native renderer.
    movePlane(byId('background'), .25, camera)
    for (const {element, depth} of planes.values()) {
        movePlane(element, depth, camera)
    }
}

function drawLayerBackground(parent, bg) {
    if (!bg) return 0
    const layers = bg.layers.length ? bg.layers :
        [{image:bg.image, offset:[0,0], zoom:1, alpha:1}]
    let index = 0
    for (const layer of layers) {
        const url = picture(layer.image)
        if (!url) continue
        const img = spriteLayer(parent, index++, url)
        Object.assign(img.style, {
            width:'100%', height:'100%', objectFit:'cover',
            left:percent(layer.offset[0]), top:percent(layer.offset[1]),
            transformOrigin:'center', transform:`scale(${bg.zoom*layer.zoom})`,
            opacity:(reducedMotion.matches ? 1 : bg.opacity)*layer.alpha
        })
    }
    return index
}

function drawSprites() {
    drawCamera()
    const data = game.sprites()
    if (data === layout) return
    layout = data
    const {active, exiting, backgrounds} = JSON.parse(data)
    for (const plane of planes.values()) {
        plane.count = drawLayerBackground(plane.element, backgrounds[plane.id])
    }
    const entries = active.map(sprite => ({sprite}))
    entries.push(...exiting)
    for (const entry of entries.sort((a,b) => a.sprite.z - b.sprite.z)) {
        const sprite = entry.sprite
        const plane = planes.get(sprite.layer)
        const leaving = entry.transition !== undefined
        const fx = spriteEffect(leaving ? entry : sprite.entering, leaving)
        if (!fx.alpha) continue
        const [x,y] = sprite.position ?? [anchors[sprite.anchor] ?? .5, 1]
        const [ax,ay] = sprite.anchor_frac ?? [.5,1]
        const layers = sprite.layers.length ? sprite.layers :
            [{image:sprite.image, offset:[0,0], zoom:1, alpha:1}]
        for (const layer of layers) {
            const url = picture(layer.image)
            if (!url) continue
            const img = spriteLayer(plane.element, plane.count++, url, fx.mask)
            const zoom = layer.zoom * fx.zoom
            Object.assign(img.style, {
                width:'auto', objectFit:'fill',
                height:'100%', left:percent(x + sprite.offset[0] + layer.offset[0] + fx.x),
                top:percent(y + sprite.offset[1] + layer.offset[1] + fx.y),
                opacity:sprite.opacity * layer.alpha * fx.alpha,
                transformOrigin:percent(ax) + ' ' + percent(ay),
                transform:`translate(${percent(-ax)},${percent(-ay)}) rotate(${sprite.rotation}rad) scale(${sprite.scale[0]*zoom},${sprite.scale[1]*zoom})`
            })
        }
    }
    for (const {element, count} of planes.values()) {
        while (element.children.length > count) element.lastChild.remove()
    }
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
        if (node.rich && node.text) richText(el, node.text)
        Object.assign(el.style, {left:percent(x), top:percent(y),
            width:w ? percent(w) : 'auto', height:h ? percent(h) : 'auto'})
    })
}

let lastLighting

function drawLighting([ambient, lights]) {
    const key = JSON.stringify([ambient, lights])
    if (key === lastLighting) return
    lastLighting = key
    const shade = byId('shade')
    const glow = byId('glow')
    shade.hidden = !lights.length && ambient.every(value => value >= 1)
    glow.hidden = !lights.length && ambient.every(value => value <= 1)
    if (shade.hidden && glow.hidden) return

    const maps = game.light_maps()
    const bytes = maps.length / 2
    const size = Math.sqrt(bytes / 4)
    for (const [index, canvas] of [shade, glow].entries()) {
        if (canvas.hidden) continue
        canvas.width = canvas.height = size
        const rgba = new Uint8ClampedArray(maps.buffer, maps.byteOffset + index*bytes, bytes)
        canvas.getContext('2d').putImageData(new ImageData(rgba, size), 0, 0)
    }
}

const segmenter = Intl.Segmenter && new Intl.Segmenter()
let typing

function richText(parent, text, animate = false) {
    parent.replaceChildren()
    const runs = []
    for (const part of JSON.parse(game.rich_text(text))) {
        const span = document.createElement('span')
        if (part.bold) span.style.fontWeight = 'bold'
        if (part.italic) span.style.fontStyle = 'italic'
        const decorations = []
        if (part.underline) decorations.push('underline')
        if (part.strikethrough) decorations.push('line-through')
        span.style.textDecorationLine = decorations.join(' ')
        if (part.color) {
            const [r,g,b,a] = part.color
            span.style.color = `rgba(${255*r},${255*g},${255*b},${a})`
        }
        if (part.size > 0) span.style.fontSize = part.size * 100 / config.width + 'cqw'
        parent.append(span)
        if (!animate) {
            span.textContent = part.text
            continue
        }
        // Reserve the entire line so wrapping stays stable while typing.
        const visible = document.createTextNode('')
        const rest = document.createElement('span')
        rest.style.visibility = 'hidden'
        rest.textContent = part.text
        span.append(visible, rest)
        const chars = segmenter ? segmenter.segment(part.text) : part.text
        const lengths = Array.from(chars, c => (c.segment ?? c).length)
        runs.push({visible, rest, lengths, text:part.text, position:0, offset:0})
    }
    if (runs.length) typing = {runs, index:0, budget:0}
}

function revealText(dt) {
    if (!typing) return
    typing.budget += reducedMotion.matches ? Infinity : dt * config.text_speed
    while (typing.budget >= 1) {
        const run = typing.runs[typing.index]
        while (typing.budget >= 1 && run.position < run.lengths.length) {
            run.offset += run.lengths[run.position++]
            typing.budget--
        }
        run.visible.data = run.text.slice(0,run.offset)
        if (run.offset < run.text.length) {
            run.rest.textContent = run.text.slice(run.offset)
            break
        }
        run.rest.remove()
        if (++typing.index === typing.runs.length) {
            typing = null
            break
        }
    }
}

function render(transition, newLine, restored) {
    const view = JSON.parse(game.view())
    if (song !== view.music) {
        song = view.music
        play(music, song)
    }
    backdrop.change(picture(view.background), transition)
    drawLighting(view.lighting)
    drawSprites()
    screens.replaceChildren()
    view.screens.forEach(drawScreen)
    options.replaceChildren()
    const line = current.Blocking?.Say ?? current.Blocking?.Narrate
    if (newLine) {
        typing = null
        dialog.replaceChildren()
        dialog.scrollTop = 0
    }
    if (line && newLine) {
        if (line.speaker) {
            const speaker = document.createElement('strong')
            richText(speaker, line.speaker)
            dialog.append(speaker)
        }
        const body = document.createElement('span')
        dialog.append(body)
        richText(body, line.text, !restored && !reducedMotion.matches && config.text_speed > 0)
    }
    const prompt = current.Menu?.prompt ?? current.Input?.prompt ?? current.Confirm?.message
    if (prompt) {
        const label = document.createElement('span')
        richText(label, prompt)
        options.append(label)
    }
    current.Menu?.choices.forEach((text,i) => {
        richText(button(options, '', () => act('menu',i)), text)
    })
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

function dispatch(event, restored = false) {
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
    render(transition, !!event, restored)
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
    if (slot) dispatch(slot.event, true)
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
stage.onclick = () => {
    if (typing) revealText(Infinity)
    else if (current?.Blocking) act()
}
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
        revealText(dt)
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
    createPlanes()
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
