const clamp = value => Math.max(0, Math.min(1, value))

function ramp(node, target, seconds = 0) {
    const param = node.gain
    const now = node.context.currentTime
    const current = param.value
    param.cancelScheduledValues(now)
    param.setValueAtTime(current, now)
    if (seconds > 0) param.linearRampToValueAtTime(target, now + seconds)
    else param.setValueAtTime(target, now)
}

// Parallel, differently timed reflections with damping in each feedback loop.
function reverb(ctx, input, output, settings, nodes) {
    for (const [delay, pan] of [[.031,-1],[.037,1],[.041,-.5],[.053,.5]]) {
        const echo = ctx.createDelay()
        echo.delayTime.value = delay
        const damping = ctx.createBiquadFilter()
        damping.frequency.value = 16000 - clamp(settings.damping)*15000
        damping.Q.value = -3
        const feedback = ctx.createGain()
        feedback.gain.value = Math.min(.94, clamp(settings.feedback))
        const stereo = ctx.createStereoPanner()
        stereo.pan.value = pan * clamp(settings.stereo_width)
        input.connect(echo).connect(damping).connect(feedback).connect(echo)
        damping.connect(stereo).connect(output)
        nodes.push(echo, damping, feedback, stereo)
    }
}

function setFilter(track, filter) {
    const key = JSON.stringify(filter)
    if (track.filterKey === key) return
    track.filterKey = key
    const {source, gain, nodes} = track
    source.disconnect()
    for (const node of nodes) node.disconnect()
    nodes.length = 0
    const settings = filter?.Filter ?? filter?.Reverb
    if (!settings) {
        source.connect(gain)
        return
    }
    const ctx = source.context
    const dry = ctx.createGain()
    const wet = ctx.createGain()
    nodes.push(dry, wet)
    dry.gain.value = 1 - clamp(settings.mix)
    wet.gain.value = clamp(settings.mix)
    source.connect(dry).connect(gain)
    wet.connect(gain)
    if (filter.Reverb) {
        wet.gain.value /= 4
        reverb(ctx, source, wet, settings, nodes)
    } else {
        const eq = ctx.createBiquadFilter()
        eq.type = settings.mode
        eq.frequency.value = Math.max(1, Math.min(ctx.sampleRate/2, settings.cutoff))
        eq.Q.value = Math.max(.001, settings.resonance)
        source.connect(eq).connect(wet)
        nodes.push(eq)
    }
}

export function createMixer(game, config, asset, report) {
    const ctx = new AudioContext()
    const musicBus = ctx.createGain()
    musicBus.gain.value = .8
    musicBus.connect(ctx.destination)
    const active = new Map()
    const fading = new Set()

    function dispose(track) {
        clearTimeout(track.timer)
        fading.delete(track)
        track.media.pause()
        track.media.removeAttribute('src')
        track.media.load()
        track.source.disconnect()
        for (const node of track.nodes) node.disconnect()
        track.gain.disconnect()
    }

    function fadeOut(track, fade) {
        if (fade <= 0) {
            dispose(track)
            return
        }
        const deadline = ctx.currentTime + fade
        if (track.deadline <= deadline) return
        track.deadline = deadline
        clearTimeout(track.timer)
        ramp(track.gain, 0, fade)
        fading.add(track)
        track.timer = setTimeout(() => dispose(track), fade * 1000)
    }

    function stop(key, fade = 0) {
        const track = active.get(key)
        if (!track) return
        active.delete(key)
        track.media.onended = track.media.onerror = track.media.onplaying = null
        if (key === 'voice') ramp(musicBus, .8, .2)
        fadeOut(track, fade)
    }

    function syncLayer(track) {
        const base = active.get('music')?.media
        if (base && track.media.duration > 0) {
            const position = base.currentTime % track.media.duration
            if (Math.abs(track.media.currentTime - position) > .04) track.media.currentTime = position
        }
    }

    function play(key, spec, {bus = ctx.destination, filter = null, ended} = {}) {
        stop(key)
        const media = new Audio()
        const source = ctx.createMediaElementSource(media)
        const gain = ctx.createGain()
        const track = {media, source, gain, nodes:[], name:spec.track}
        active.set(key, track)
        setFilter(track, filter)
        gain.connect(bus)
        media.loop = !!spec.loop_
        gain.gain.value = 0
        ramp(gain, spec.volume ?? 1, spec.fade)
        const finish = error => {
            if (active.get(key) !== track) return
            stop(key)
            if (error) report(spec.track + ' — ' + error.message)
            ended?.()
        }
        media.onended = () => finish()
        media.onerror = () => finish(media.error)
        media.onplaying = () => {
            if (key === 'voice') ramp(musicBus, .4, .08)
            if (bus === musicBus && key !== 'music') syncLayer(track)
            if (key === 'music') {
                for (const [id, layer] of active) {
                    if (typeof id === 'string' && id.startsWith('layer:')) syncLayer(layer)
                }
            }
        }
        const url = asset(key === 'voice' ? config.voice_dir : config.audio_dir, spec.track)
        if (url) {
            media.src = url
            media.play().catch(finish)
        } else queueMicrotask(() => finish(Error('Missing audio')))
    }

    function state() {
        return JSON.parse(game.audio_state())
    }

    function channel(name, data) {
        const key = 'channel:' + name
        if (!data?.current) return
        const spec = data.current
        play(key, {...spec, volume:spec.volume * data.volume}, {
            filter:data.filter,
            ended() {
                game.channel_ended(name)
                channel(name, state().channels[name])
            }
        })
    }

    function layer(name, data, fade) {
        if (!data) return
        const key = 'layer:' + name
        const existing = active.get(key)
        if (existing?.name === data.track) ramp(existing.gain, data.volume, fade)
        else play(key, {...data, loop_:true, fade}, {bus:musicBus})
    }

    function baseMusic(track, fade) {
        for (const key of active.keys()) {
            if (key === 'music' || (typeof key === 'string' && key.startsWith('layer:'))) stop(key, fade)
        }
        if (track) play('music', {track, loop_:true, fade}, {bus:musicBus})
    }

    function voice(track) {
        play('voice', {track})
    }

    function effect(command) {
        if (command === 'StopVoice') return stop('voice')
        const [type, data] = Object.entries(command)[0]
        if (!data) return
        const key = 'channel:' + data.channel
        switch (type) {
            case 'PlayMusic': baseMusic(data.track, data.fade); break
            case 'StopMusic': baseMusic(null, data.fade); break
            case 'MusicLayer': layer(data.name, state().layers[data.name], data.fade); break
            case 'MusicLayerOff': stop('layer:' + data.name, data.fade); break
            case 'PlaySfx': play(Symbol(), data); break
            case 'PlayVoice': voice(data.track); break
            case 'PlayChannel': channel(data.channel, state().channels[data.channel]); break
            case 'QueueChannel':
                if (!active.has(key)) channel(data.channel, state().channels[data.channel])
                break
            case 'StopChannel': stop(key, data.fade); break
            case 'VolumeChannel': {
                const track = active.get(key)
                if (track) ramp(track.gain, state().channels[data.channel].current.volume * data.volume, data.fade)
                break
            }
            case 'FilterChannel':
                if (active.has(key)) setFilter(active.get(key), data.filter)
                break
            case 'StopAll':
                for (const track of fading) fadeOut(track, data.fade)
                for (const id of active.keys()) stop(id, data.fade)
                break
        }
    }

    function reset() {
        ctx.resume().catch(error => report(error.message))
        for (const key of active.keys()) stop(key)
        for (const track of fading) dispose(track)
        const saved = state()
        baseMusic(saved.music, 0)
        for (const [name, data] of Object.entries(saved.layers)) layer(name, data, 0)
        for (const [name, data] of Object.entries(saved.channels)) channel(name, data)
    }

    return {effect, voice, reset, stopVoice: () => stop('voice')}
}
