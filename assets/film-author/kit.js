// Film runtime: maths, keyframed camera tracks, word reveals and the player.
// Every frame is a pure function of t. The film calls Film.start(seek, duration) once.
;(() => {
  const $ = (id) => document.getElementById(id)
  const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x))
  const seg = (t, a, b) => cl((t - a) / (b - a)) // 0 before a, 1 after b
  const mix = (a, b, p) => a + (b - a) * p
  const out = (x) => 1 - Math.pow(1 - x, 4) // fast start, long settle
  const io = (x) => (x < 0.5 ? 8 * x ** 4 : 1 - Math.pow(-2 * x + 2, 4) / 2)
  const ioc = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - Math.pow(-2 * x + 2, 3) / 2)
  const inn = (x) => x * x * x
  const spr = (x) => (x <= 0 ? 0 : 1 - Math.exp(-7.5 * x) * Math.cos(9 * x)) // spring, settles by x = 1
  const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
  const col = (a, b, p) => {
    const x = hex(a),
      y = hex(b)
    return `rgb(${x.map((v, i) => Math.round(mix(v, y[i], p))).join()})`
  }

  // Monotone cubic through keyframes [t, v1, v2, ...]: continuous velocity, no overshoot.
  // Use it for the camera: [t, x, y, Math.log(zoom), roll]. Zoom is keyed in log space so
  // a push from 1x to 4x feels even.
  function track(keys) {
    const n = keys.length,
      d = keys[0].length - 1,
      m = keys.map(() => Array(d).fill(0))
    for (let j = 0; j < d; j++)
      for (let i = 1; i < n - 1; i++) {
        const h0 = keys[i][0] - keys[i - 1][0],
          h1 = keys[i + 1][0] - keys[i][0]
        const s0 = (keys[i][j + 1] - keys[i - 1][j + 1]) / h0,
          s1 = (keys[i + 1][j + 1] - keys[i][j + 1]) / h1
        if (s0 * s1 > 0) {
          const a = 2 * h1 + h0,
            b = h1 + 2 * h0
          m[i][j] = (a + b) / (a / s0 + b / s1)
        }
      }
    return (t) => {
      if (t <= keys[0][0]) return keys[0].slice(1)
      if (t >= keys[n - 1][0]) return keys[n - 1].slice(1)
      let i = 0
      while (t >= keys[i + 1][0]) i++
      const h = keys[i + 1][0] - keys[i][0],
        u = (t - keys[i][0]) / h,
        u2 = u * u,
        u3 = u2 * u
      return m[i].map(
        (_, j) =>
          (2 * u3 - 3 * u2 + 1) * keys[i][j + 1] +
          (u3 - 2 * u2 + u) * h * m[i][j] +
          (3 * u2 - 2 * u3) * keys[i + 1][j + 1] +
          (u3 - u2) * h * m[i + 1][j],
      )
    }
  }

  // The camera of the film: keys [t, x, y, Math.log(zoom), roll] as in track, but where the zoom
  // changes, x and y move with 1 / zoom, so the world point that sits on the same pixel in both
  // keys stays on that pixel all through the move: a dive lands on its target instead of swooping.
  function camera(keys) {
    const plain = track(keys)
    return (t) => {
      const v = plain(t)
      if (t <= keys[0][0] || t >= keys[keys.length - 1][0]) return v
      let i = 0
      while (t >= keys[i + 1][0]) i++
      const a = keys[i],
        b = keys[i + 1]
      if (Math.abs(b[3] - a[3]) < 1e-9) return v
      const p = (Math.exp(-v[2]) - Math.exp(-a[3])) / (Math.exp(-b[3]) - Math.exp(-a[3]))
      return [mix(a[1], b[1], p), mix(a[2], b[2], p), v[2], v[3]]
    }
  }

  // Motion in seconds. settle: 0 before start, then half the way left every halfLife seconds.
  const settle = (t, start, halfLife) =>
    t <= start ? 0 : 1 - Math.pow(0.5, (t - start) / halfLife)
  // A cut that carries the speed: the shot after a cut at `at` starts moving at `speed` (px per
  // second, the speed the last shot had) and eases off with halfLife, so the eye keeps its motion.
  const carry = (t, at, speed, halfLife) =>
    t <= at ? 0 : ((speed * halfLife) / Math.LN2) * (1 - Math.pow(0.5, (t - at) / halfLife))
  // A spring from 0 to 1 that starts at `start`, overshoots by `overshoot` (0.12 is 12 %) once and
  // stays within 2 % of 1 after `seconds`.
  function spring(t, start, seconds, overshoot = 0.1) {
    if (!(overshoot > 0 && overshoot < 1))
      throw new Error(`spring overshoot is ${overshoot}; it is above 0 and under 1`)
    if (t <= start) return 0
    const l = Math.log(overshoot),
      zeta = -l / Math.sqrt(Math.PI * Math.PI + l * l),
      root = Math.sqrt(1 - zeta * zeta),
      omega = -Math.log(0.02 * root) / (zeta * seconds),
      x = t - start
    return (
      1 -
      Math.exp(-zeta * omega * x) *
        (Math.cos(omega * root * x) + (zeta / root) * Math.sin(omega * root * x))
    )
  }
  // Poses held on steps of 1 / fps seconds, 12 a second by default: a hand-animated feel.
  const steps = (t, fps = 12) => Math.floor(t * fps + 1e-9) / fps
  // Through a hold, a drift of `speed` px a second from `start`: 30 px a second on a flat surface is
  // the least the floor sees as motion.
  const drift = (t, start, speed = 30) => Math.max(0, t - start) * speed
  // A number in [0, 1) for each whole i and seed, always the same: particles placed by hash seek.
  const hash = (i, seed = 0) => {
    const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453123
    return x - Math.floor(x)
  }
  // Smooth noise in [-1, 1] along x, made of hashes at whole numbers: a wander that seeks.
  const noise = (x, seed = 0) => {
    const i = Math.floor(x),
      f = x - i,
      u = f * f * (3 - 2 * f)
    return 2 * mix(hash(i, seed), hash(i + 1, seed), u) - 1
  }

  const op = (e, v) => {
    e.style.opacity = v
    e.style.visibility = v <= 0.001 ? 'hidden' : 'visible'
  }
  const tf = (e, s) => {
    e.style.transform = s
  }

  // A line whose words rise in one after another and leave together.
  // Returns (t, inAt, outAt, step) => void.
  function words(id) {
    const e = $(id)
    e.innerHTML = e.innerHTML
      .split('<br>')
      .map((l) =>
        l
          .trim()
          .split(' ')
          .map((w) => `<span class="w">${w}</span>`)
          .join(' '),
      )
      .join('<br>')
    const ws = [...e.querySelectorAll('.w')]
    return (t, a, b, step = 0.075) => {
      const x = seg(t, b, b + 0.35)
      op(e, t < a ? 0 : 1 - x)
      tf(e, `translateY(${-26 * inn(x)}px)`)
      ws.forEach((w, i) => {
        const p = seg(t, a + i * step, a + i * step + 0.7)
        w.style.opacity = cl(p * 2.4)
        w.style.transform = `translateY(${(1 - out(p)) * 0.42}em)`
      })
    }
  }

  // Characters typed at `rate` per second from `start`.
  const typed = (text, t, start, rate = 30) =>
    text.slice(0, Math.max(0, Math.floor((t - start) * rate)))

  // Background texture for a ground or a panel, drawn as a CSS background image and marked
  // data-texture so the checks can find it. kind: 'grain' (film grain), 'dots', 'lines', 'grid' or
  // 'mark' (a pattern of the product's symbol: opts.mark is SVG markup drawn in a 100x100 box).
  // Brand guides keep such patterns quiet and large, so the kit caps the opacity and keeps the
  // motif big enough not to shimmer on screen; asking for more is clamped. Static: to drift it,
  // set el.style.backgroundPosition from t in seek.
  const TEXTURE = {
    grain: { opacity: 0.08, size: 240 },
    dots: { opacity: 0.1, size: 24 },
    lines: { opacity: 0.1, size: 24 },
    grid: { opacity: 0.1, size: 48 },
    mark: { opacity: 0.06, size: 160 },
  }
  function texture(el, kind, opts = {}) {
    const limit = TEXTURE[kind]
    if (!limit)
      throw new Error(`texture: unknown kind ${kind}; use ${Object.keys(TEXTURE).join(', ')}`)
    if (kind === 'mark' && !opts.mark)
      throw new Error(
        'texture: a mark pattern needs opts.mark, the symbol as SVG markup in a 100x100 box',
      )
    const color = opts.color ?? '#000'
    const opacity = Math.min(opts.opacity ?? limit.opacity, limit.opacity)
    const size = Math.max(opts.size ?? limit.size, limit.size)
    const angle = opts.angle ?? -18
    const tile = {
      grain: `<filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0"/></filter><rect width="100" height="100" filter="url(#n)" fill="${color}"/>`,
      dots: `<circle cx="50" cy="50" r="7" fill="${color}"/>`,
      lines: `<path d="M-10 110 L110 -10" stroke="${color}" stroke-width="5"/>`,
      grid: `<path d="M0 0.5 H100 M0.5 0 V100" stroke="${color}" stroke-width="2" fill="none"/>`,
      mark: `<g transform="rotate(${angle} 50 50) translate(22 22) scale(0.56)" fill="${color}" color="${color}">${opts.mark}</g>`,
    }[kind]
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" opacity="${opacity}">${tile}</svg>`
    el.dataset.texture = kind
    el.style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
    el.style.backgroundSize = `${size}px ${size}px`
    el.style.backgroundRepeat = 'repeat'
    return { opacity, size }
  }

  // Clear space on a texture layer around `elements` (a logo, a line), `margin` px out on every
  // side, as brand guides keep around a logo: the texture is masked away there. Call it from
  // seek when the elements move, so the space follows them. The zones are kept in
  // data-clear, where the checks read them.
  function clearAround(el, elements, margin = 48) {
    const box = el.getBoundingClientRect()
    const scale = el.offsetWidth ? box.width / el.offsetWidth : 1
    const zones = elements.filter(Boolean).map((e) => {
      const r = e.getBoundingClientRect()
      return [
        (r.left - box.left) / scale - margin,
        (r.top - box.top) / scale - margin,
        r.width / scale + 2 * margin,
        r.height / scale + 2 * margin,
      ].map((v) => Math.round(v))
    })
    el.dataset.clear = JSON.stringify(zones)
    const solid = 'linear-gradient(#000,#000)'
    el.style.maskImage = [solid, ...zones.map(() => solid)].join(',')
    el.style.maskSize = ['100% 100%', ...zones.map((z) => `${z[2]}px ${z[3]}px`)].join(',')
    el.style.maskPosition = ['0 0', ...zones.map((z) => `${z[0]}px ${z[1]}px`)].join(',')
    el.style.maskRepeat = 'no-repeat'
    el.style.maskComposite = 'exclude'
  }

  // Player: fits the stage (1920x1080 unless `options` says otherwise) to the window, plays and
  // loops, and exposes the render contract: window.film {duration, seek, play, pause},
  // window.seek, window.FILM {duration, fps: 60, cues, width, height, bpm} and window.READY once
  // fonts are loaded; cues are the film's sound cues, [{ t, sound }], and bpm the tempo the film is
  // cut to. ?render=1 starts paused, and so does the first outside call to window.seek.
  function start(seek, duration, cues = [], options = {}) {
    const stage = $('stage')
    const { width = 1920, height = 1080, bpm } = options
    const fit = () => {
      const s = Math.min(innerWidth / width, innerHeight / height)
      stage.style.transform = `translate(${(innerWidth - width * s) / 2}px,${(innerHeight - height * s) / 2}px) scale(${s})`
    }
    addEventListener('resize', fit)
    fit()
    let T = 0,
      last = null,
      playing = !new URLSearchParams(location.search).has('render')
    const pure = (t) => seek(((t % duration) + duration) % duration)
    const loop = (n) => {
      if (playing) {
        if (last !== null) T = (T + Math.min(0.1, (n - last) / 1000)) % duration
        pure(T)
      }
      last = n
      requestAnimationFrame(loop)
    }
    // An outside seek pauses playback, so a renderer gets exactly the instant it asked for.
    window.film = {
      duration,
      seek(t) {
        playing = false
        T = t
        pure(t)
      },
      play() {
        playing = true
      },
      pause() {
        playing = false
      },
      get time() {
        return T
      },
    }
    window.seek = window.film.seek
    window.FILM = { duration, fps: 60, cues, width, height, ...(bpm === undefined ? {} : { bpm }) }
    addEventListener('keydown', (e) => {
      if (e.key === ' ') {
        e.preventDefault()
        playing = !playing
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        playing = false
        T = (T + (e.key === 'ArrowRight' ? 0.1 : duration - 0.1)) % duration
        pure(T)
      } else if (e.key === 'Home') {
        T = 0
        pure(0)
      }
    })
    pure(0)
    document.fonts.ready.then(() => {
      pure(T)
      window.READY = true
      requestAnimationFrame(loop)
    })
  }

  window.Film = {
    $,
    cl,
    seg,
    mix,
    out,
    io,
    ioc,
    inn,
    spr,
    col,
    track,
    camera,
    settle,
    carry,
    spring,
    steps,
    drift,
    hash,
    noise,
    op,
    tf,
    words,
    typed,
    texture,
    clearAround,
    start,
  }
})()
