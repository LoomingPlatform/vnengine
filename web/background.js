export const directions = { Left: [-1,0], Right: [1,0], Up: [0,-1], Down: [0,1] }

// Both inputs are already cropped to the stage. Draw only while a transition runs.
function paint(ctx, old, next, kind, params, t, pixels) {
    const { width: w, height: h } = next
    ctx.save()
    ctx.fillStyle = 'black'
    ctx.fillRect(0, 0, w, h)
    const [dx, dy] = directions[params.direction] ?? [0,0]
    if (kind === 'Push') {
        ctx.drawImage(old, Math.round(dx*w*t), Math.round(dy*h*t))
    } else if (kind === 'Zoom') {
        ctx.drawImage(old, -w*.15*t, -h*.15*t, w*(1+.3*t), h*(1+.3*t))
    } else {
        ctx.drawImage(old, 0, 0)
    }

    switch (kind) {
        case 'Fade':
            if (t >= .5) ctx.drawImage(next, 0, 0)
            ctx.fillStyle = 'rgb(' + params.color.map(c => c*255).join(',') + ')'
            ctx.globalAlpha = 1 - Math.abs(2*t - 1)
            ctx.fillRect(0, 0, w, h)
            break
        case 'Slide':
        case 'Push':
            ctx.drawImage(next, Math.round(dx*w*(t-1)), Math.round(dy*h*(t-1)))
            break
        case 'Zoom': {
            const margin = .1*(1-t)
            ctx.globalAlpha = t
            ctx.drawImage(next, w*margin, h*margin, w*(1-2*margin), h*(1-2*margin))
            break
        }
        case 'Pixelate': {
            const block = 1 + Math.round(47*(1-Math.abs(2*t-1)))
            const cols = Math.ceil(w/block), rows = Math.ceil(h/block)
            pixels.drawImage(t < .5 ? old : next, 0, 0, cols, rows)
            ctx.imageSmoothingEnabled = false
            ctx.drawImage(pixels.canvas, 0, 0, cols, rows, 0, 0, w, h)
            break
        }
        case 'Blinds':
        case 'Iris':
        case 'Squares':
            reveal(ctx, kind, params, t, w, h)
            ctx.drawImage(next, 0, 0)
            break
        default:
            ctx.globalAlpha = t
            ctx.drawImage(next, 0, 0)
    }
    ctx.restore()
}

export function reveal(ctx, kind, params, t, w, h) {
    ctx.beginPath()
    if (kind === 'Iris') {
        if (params.inward) ctx.rect(0, 0, w, h)
        ctx.moveTo(w/2, h/2)
        ctx.arc(w/2, h/2, Math.hypot(w,h)/2 * (params.inward ? 1-t : t), 0, 2*Math.PI)
    } else if (kind === 'Blinds') {
        const n = Math.min(256, Math.max(1, params.strips))
        for (let i=0; i<n; i++) {
            if (params.vertical) ctx.rect(i*w/n, 0, t*w/n, h)
            else ctx.rect(0, i*h/n, w, t*h/n)
        }
    } else {
        const n = Math.min(64, Math.max(1, params.cells))
        // Stable cell order across frames, independent of the script PRNG.
        for (let i=0; i<n*n; i++) {
            if ((i*.61803398875) % 1 < t) {
                ctx.rect((i%n)*w/n, Math.floor(i/n)*h/n, w/n+1, h/n+1)
            }
        }
    }
    ctx.clip(params.inward ? 'evenodd' : 'nonzero')
}

export function background(canvas, config) {
    const scale = Math.min(1, 1920/config.width, 1920/config.height)
    canvas.width = Math.max(1, Math.round(config.width*scale))
    canvas.height = Math.max(1, Math.round(config.height*scale))
    const ctx = canvas.getContext('2d', {alpha:false})
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let active, source, revision = 0, decoding = false
    let resetWorld

    async function change(url, transition, standalone = false) {
        if (url === source && !transition) return
        const request = ++revision
        const revealCurrent = standalone && url === source
        resetWorld?.()
        source = url
        active = null
        decoding = !!url
        const next = canvas.cloneNode().getContext('2d', {alpha:false})
        const {width, height} = canvas
        if (url) {
            const image = new Image()
            image.src = url
            try {
                await image.decode()
            } catch (error) {
                console.warn('Cannot decode background', error)
            }
            if (request !== revision) return
            decoding = false
            if (image.naturalWidth) {
                const zoom = Math.max(width/image.naturalWidth, height/image.naturalHeight)
                const w = image.naturalWidth*zoom, h = image.naturalHeight*zoom
                next.drawImage(image, (width-w)/2, (height-h)/2, w, h)
            }
        }
        const [kind, params] = Object.entries(transition ?? {})[0] ?? []
        if (!params?.duration || reduced.matches) {
            ctx.drawImage(next.canvas, 0, 0)
            return
        }
        const old = canvas.cloneNode().getContext('2d')
        if (!revealCurrent || kind === 'Fade' || kind === 'Pixelate') old.drawImage(canvas, 0, 0)
        // Standalone fades cover sprites and lighting as well as the backdrop.
        const world = canvas.parentElement
        const stage = world?.parentElement
        const fadeWorld = stage && standalone && kind === 'Fade'
        const dissolveWorld = stage && revealCurrent && kind === 'Dissolve'
        if (fadeWorld || dissolveWorld) {
            stage.style.backgroundColor = fadeWorld
                ? 'rgb(' + params.color.map(c => c*255).join(',') + ')' : 'black'
            resetWorld = () => {
                world.style.removeProperty('opacity')
                stage.style.removeProperty('background-color')
                resetWorld = null
            }
        }
        const pixels = kind === 'Pixelate' ? canvas.cloneNode().getContext('2d') : null
        let elapsed = 0
        active = dt => {
            elapsed += dt
            if (elapsed >= params.duration || reduced.matches) {
                ctx.drawImage(next.canvas, 0, 0)
                resetWorld?.()
                active = null
            } else if (fadeWorld || dissolveWorld) {
                const t = elapsed / params.duration
                world.style.opacity = fadeWorld ? Math.abs(2*t-1) : t
                if (dissolveWorld || t >= .5) ctx.drawImage(next.canvas, 0, 0)
            } else {
                paint(ctx, old.canvas, next.canvas, kind, params, elapsed/params.duration, pixels)
            }
        }
    }

    function tick(dt) {
        active?.(dt)
        return decoding || !!active
    }

    return {change, tick}
}
